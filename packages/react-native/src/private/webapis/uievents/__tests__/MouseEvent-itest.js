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

import EventTarget from '../../dom/events/EventTarget';
import MouseEvent from '../MouseEvent';
import UIEvent from '../UIEvent';

/**
 * Options that the types do not allow.
 */
function untyped(options: unknown): $FlowFixMe {
  return options;
}

/**
 * The keys that a loop over the event does not have.
 */
function getMissingKeys(
  event: interface {},
  expected: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const keys: Set<string> = new Set();
  for (const key in event) {
    keys.add(key);
  }
  return expected.filter(key => !keys.has(key));
}

describe('UIEvent', () => {
  it('is a global', () => {
    expect(untyped(globalThis).UIEvent).toBe(UIEvent);
  });

  it('has the default values of the specification', () => {
    const event = new UIEvent('custom');
    expect(event).toBeInstanceOf(Event);
    expect(event.detail).toBe(0);
    expect(event.view).toBe(null);
    expect(String(event)).toBe('[object UIEvent]');
  });

  it('takes its options', () => {
    const event = new UIEvent('custom', {
      detail: 3,
      view: globalThis,
      bubbles: true,
    });
    expect(event.detail).toBe(3);
    expect(event.view).toBe(globalThis);
    expect(event.bubbles).toBe(true);
  });

  it('has enumerable attributes', () => {
    expect(getMissingKeys(new UIEvent('custom'), ['detail', 'view'])).toEqual(
      [],
    );
  });
});

describe('MouseEvent', () => {
  it('is a global', () => {
    expect(untyped(globalThis).MouseEvent).toBe(MouseEvent);
  });

  it('has the default values of the specification', () => {
    const event = new MouseEvent('custom');
    expect(event).toBeInstanceOf(UIEvent);
    expect(String(event)).toBe('[object MouseEvent]');
    expect(event.isTrusted).toBe(false);
    for (const key of [
      'button',
      'buttons',
      'clientX',
      'clientY',
      'screenX',
      'screenY',
      'movementX',
      'movementY',
      'pageX',
      'pageY',
      'offsetX',
      'offsetY',
      'x',
      'y',
    ]) {
      expect([key, untyped(event)[key]]).toEqual([key, 0]);
    }
    for (const key of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      expect([key, untyped(event)[key]]).toEqual([key, false]);
    }
    expect(event.relatedTarget).toBe(null);
  });

  it('takes its options', () => {
    const relatedTarget = new EventTarget();
    const options = {
      altKey: true,
      button: 1,
      buttons: 4,
      clientX: 1.5,
      clientY: 2,
      movementX: 2,
      movementY: 3,
      relatedTarget,
      screenX: 3.25,
      screenY: 4,
    };
    const event = new MouseEvent('custom', options);
    for (const key of Object.keys(options)) {
      expect([key, untyped(event)[key]]).toEqual([key, options[key]]);
    }
    // Only the host platform knows the offset to a target.
    expect([event.x, event.pageX, event.offsetX]).toEqual([1.5, 1.5, 1.5]);
  });

  it('has enumerable attributes and methods', () => {
    expect(
      getMissingKeys(new MouseEvent('custom'), [
        'altKey',
        'button',
        'buttons',
        'clientX',
        'clientY',
        'ctrlKey',
        'getModifierState',
        'metaKey',
        'movementX',
        'movementY',
        'offsetX',
        'offsetY',
        'pageX',
        'pageY',
        'relatedTarget',
        'screenX',
        'screenY',
        'shiftKey',
        'x',
        'y',
      ]),
    ).toEqual([]);
  });

  it('knows which modifier keys are pressed', () => {
    const event = new MouseEvent('custom', {ctrlKey: true, shiftKey: true});
    expect(event.getModifierState('Control')).toBe(true);
    expect(event.getModifierState('Shift')).toBe(true);
    expect(event.getModifierState('Alt')).toBe(false);
    expect(event.getModifierState('Meta')).toBe(false);
    const other = new MouseEvent('custom', {altKey: true, metaKey: true});
    expect(other.getModifierState('Control')).toBe(false);
    expect(other.getModifierState('Shift')).toBe(false);
    expect(other.getModifierState('Alt')).toBe(true);
    expect(other.getModifierState('Meta')).toBe(true);
    expect(event.getModifierState('shift')).toBe(false);
    expect(() => {
      // $FlowExpectedError[incompatible-type]
      event.getModifierState();
    }).toThrow(
      "Failed to execute 'getModifierState' on 'MouseEvent': 1 argument required, but only 0 present.",
    );
  });
});
