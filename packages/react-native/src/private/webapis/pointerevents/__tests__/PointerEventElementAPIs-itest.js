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

import type {Root} from '@react-native/fantom';

import {PointerEventTestBed} from '../../../renderer/events/__tests__/pointerevents/PointerEventTestBed';

const BOX = {width: 100, height: 100};

function getErrorName(callback: () => void): string {
  try {
    callback();
  } catch (error) {
    return error.name;
  }
  return 'no error';
}

/**
 * Renders the box `A`, which has no listeners.
 */
function withBox(
  callback: (bed: PointerEventTestBed, root: Root, box: $FlowFixMe) => void,
): void {
  const bed = new PointerEventTestBed();
  try {
    const root = bed.render(bed.node('A', {style: BOX, listen: []}));
    callback(bed, root, bed.element('A'));
  } finally {
    bed.dispose();
  }
}

// https://www.w3.org/TR/pointerevents3/#extensions-to-the-element-interface
describe('pointer capture methods', () => {
  it('throw when the pointer does not exist', () => {
    withBox((bed, root, box) => {
      expect(getErrorName(() => box.setPointerCapture(999))).toBe(
        'NotFoundError',
      );
      expect(getErrorName(() => box.releasePointerCapture(999))).toBe(
        'NotFoundError',
      );
      expect(box.hasPointerCapture(999)).toBe(false);
    });
  });

  // https://webidl.spec.whatwg.org/#js-long
  it('convert the identifier like a browser', () => {
    withBox((bed, root, box) => {
      const mouse = bed.pointer('mouse', root, {pointerIdOffset: 5});
      mouse.down(50, 50);
      bed.runJS();
      const {pointerId} = mouse;
      for (const same of [
        pointerId + 0.7,
        String(pointerId),
        pointerId + 2 ** 32,
      ]) {
        box.setPointerCapture(same);
        expect(box.hasPointerCapture(pointerId)).toBe(true);
        expect(box.hasPointerCapture(same)).toBe(true);
        box.releasePointerCapture(same);
        expect(box.hasPointerCapture(pointerId)).toBe(false);
      }
      for (const none of [undefined, NaN, Infinity]) {
        expect(getErrorName(() => box.setPointerCapture(none))).toBe(
          'NotFoundError',
        );
        expect(box.hasPointerCapture(none)).toBe(false);
      }
      for (const method of [
        'setPointerCapture',
        'hasPointerCapture',
        'releasePointerCapture',
      ]) {
        expect(getErrorName(() => box[method]())).toBe('TypeError');
      }
    });
  });

  it('throw when the element is not in the tree', () => {
    withBox((bed, root, box) => {
      const mouse = bed.pointer('mouse', root);
      mouse.down(300, 300);
      bed.runJS();
      bed.update(root, bed.node('B', {style: BOX}));
      expect(getErrorName(() => box.setPointerCapture(mouse.pointerId))).toBe(
        'InvalidStateError',
      );
      // An unknown pointer comes first.
      expect(getErrorName(() => box.setPointerCapture(999))).toBe(
        'NotFoundError',
      );
      expect(
        getErrorName(() => box.releasePointerCapture(mouse.pointerId)),
      ).toBe('no error');
    });
  });

  it('do nothing while no button is pressed', () => {
    withBox((bed, root, box) => {
      const mouse = bed.pointer('mouse', root);
      mouse.hover(50, 50);
      bed.runJS();
      box.setPointerCapture(mouse.pointerId);
      expect(box.hasPointerCapture(mouse.pointerId)).toBe(false);
    });
  });

  // https://www.w3.org/TR/pointerevents3/#dfn-active-pointer
  it('know a mouse that left the app, but not a pointer that is gone', () => {
    withBox((bed, root, box) => {
      box.addEventListener('pointermove', () => {});
      const mouse = bed.pointer('mouse', root);
      mouse.hover(50, 50);
      bed.runJS();
      mouse.leave();
      bed.runJS();
      const mouseId = mouse.pointerId;
      expect(getErrorName(() => box.setPointerCapture(mouseId))).toBe(
        'no error',
      );
      expect(getErrorName(() => box.releasePointerCapture(mouseId))).toBe(
        'no error',
      );
      expect(box.hasPointerCapture(mouseId)).toBe(false);

      // The mouse is disconnected.
      mouse.hover(50, 50);
      mouse.cancel();
      bed.runJS();
      expect(getErrorName(() => box.setPointerCapture(mouseId))).toBe(
        'NotFoundError',
      );

      const touch = bed.pointer('touch', root);
      touch.down(50, 50);
      touch.up();
      bed.runJS();
      expect(getErrorName(() => box.setPointerCapture(touch.pointerId))).toBe(
        'NotFoundError',
      );
    });
  });
});

// https://html.spec.whatwg.org/multipage/webappapis.html#event-handler-idl-attributes
describe('event handler attributes', () => {
  it('call the handler with the target as `this`', () => {
    withBox((bed, root, box) => {
      const calls: Array<string> = [];
      const targets: {[name: string]: $FlowFixMe} = {
        box,
        document: root.document,
        window: globalThis,
      };
      const mouse = bed.pointer('mouse', root);
      try {
        for (const name of Object.keys(targets)) {
          const target = targets[name];
          target.onpointerdown = function (this: unknown, event: PointerEvent) {
            calls.push(
              `${name} ${String(this === target)} ${String(event.currentTarget === target)}`,
            );
            if (name === 'box') {
              // $FlowFixMe[object-this-reference]
              // $FlowFixMe[incompatible-type]
              const element = this as $FlowFixMe;
              element.setPointerCapture(event.pointerId);
            }
          };
        }
        mouse.down(50, 50);
        bed.runJS();
      } finally {
        for (const name of Object.keys(targets)) {
          targets[name].onpointerdown = null;
        }
      }
      expect(calls).toEqual([
        'box true true',
        'document true true',
        'window true true',
      ]);
      expect(box.hasPointerCapture(mouse.pointerId)).toBe(true);
    });
  });

  // Native code sends only what something listens to, and it never forgets a
  // listener. So nothing else in this file may listen to these events.
  it('get events that nothing else listens to', () => {
    withBox((bed, root) => {
      const calls: Array<string> = [];
      const {document} = root as $FlowFixMe;
      const window = globalThis as $FlowFixMe;
      document.onpointermove = () => calls.push('document');
      window.onpointerup = () => calls.push('window');
      document.documentElement.onpointercancel = () => calls.push('html');
      const mouse = bed.pointer('mouse', root);
      mouse.hover(50, 50);
      mouse.down(50, 50);
      mouse.up();
      mouse.down(50, 50);
      mouse.cancel();
      bed.runJS();
      document.onpointermove = null;
      window.onpointerup = null;
      expect(calls).toEqual(['document', 'window', 'html']);
    });
  });

  it('do not change listeners for other events', () => {
    withBox((bed, root, box) => {
      const calls: Array<string> = [];
      for (const target of [box, root.document as $FlowFixMe]) {
        target.addEventListener('custom', () => calls.push(target.nodeName));
      }
      box.dispatchEvent(new Event('custom', {bubbles: true}));
      expect(calls).toEqual([box.nodeName, '#document']);
    });
  });

  it('keep their place among the listeners when they change', () => {
    withBox((bed, root, box) => {
      const calls: Array<string> = [];
      box.onpointerdown = () => calls.push('old handler');
      box.addEventListener('pointerdown', () => calls.push('listener'));
      box.onpointerdown = () => calls.push('new handler');
      bed.pointer('mouse', root).down(50, 50);
      bed.runJS();
      expect(calls).toEqual(['new handler', 'listener']);
    });
  });
});
