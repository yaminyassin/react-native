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

import type {PointerEventInit} from '../PointerEvent';

import Event from '../../dom/events/Event';
import EventTarget from '../../dom/events/EventTarget';
import MouseEvent from '../../uievents/MouseEvent';
import PointerEvent from '../PointerEvent';

const {PI} = Math;

/**
 * Options that the types do not allow.
 */
function untyped(options: unknown): $FlowFixMe {
  return options;
}

function getErrorName(callback: () => unknown): string {
  try {
    callback();
  } catch (error) {
    return error.name;
  }
  return 'no error';
}

describe('PointerEvent', () => {
  it('is a global', () => {
    expect(untyped(globalThis).PointerEvent).toBe(PointerEvent);
  });

  it('has the default values of the specification', () => {
    for (const event of [
      new PointerEvent('pointermove'),
      new PointerEvent('pointermove', {}),
    ]) {
      expect(event).toBeInstanceOf(MouseEvent);
      expect(String(event)).toBe('[object PointerEvent]');
      expect(event.isTrusted).toBe(false);
      expect(event.bubbles).toBe(false);
      expect(event.cancelable).toBe(false);
      expect(event.composed).toBe(false);
      expect(event.pointerId).toBe(0);
      expect(event.pointerType).toBe('');
      expect(event.isPrimary).toBe(false);
      expect(event.persistentDeviceId).toBe(0);
      expect(event.width).toBe(1);
      expect(event.height).toBe(1);
      expect(event.pressure).toBe(0);
      expect(event.tangentialPressure).toBe(0);
      expect(event.tiltX).toBe(0);
      expect(event.tiltY).toBe(0);
      expect(event.twist).toBe(0);
      expect(event.altitudeAngle).toBe(PI / 2);
      expect(event.azimuthAngle).toBe(0);
      expect(event.getCoalescedEvents()).toEqual([]);
      expect(event.getPredictedEvents()).toEqual([]);
    }
  });

  // https://www.w3.org/TR/pointerevents3/#converting-between-tiltx-tilty-and-altitudeangle-azimuthangle
  // and the web platform test pointerevent_tiltX_tiltY_to_azimuth_altitude.
  it('computes the angles from the tilt', () => {
    const cases = [
      [
        {tiltX: 0, tiltY: 0},
        {altitudeAngle: PI / 2, azimuthAngle: 0},
      ],
      [
        {tiltX: 0, tiltY: 90},
        {altitudeAngle: 0, azimuthAngle: PI / 2},
      ],
      [
        {tiltX: 0, tiltY: -90},
        {altitudeAngle: 0, azimuthAngle: (3 * PI) / 2},
      ],
      [
        {tiltX: 90, tiltY: 0},
        {altitudeAngle: 0, azimuthAngle: 0},
      ],
      [
        {tiltX: 90, tiltY: 90},
        {altitudeAngle: 0, azimuthAngle: 0},
      ],
      [
        {tiltX: -90, tiltY: 0},
        {altitudeAngle: 0, azimuthAngle: PI},
      ],
      [
        {tiltX: -90, tiltY: 45},
        {altitudeAngle: 0, azimuthAngle: 0},
      ],
      [
        {tiltX: 45, tiltY: 90},
        {altitudeAngle: 0, azimuthAngle: 0},
      ],
      [
        {tiltX: 0, tiltY: 45},
        {altitudeAngle: PI / 4, azimuthAngle: PI / 2},
      ],
      [{tiltX: 45}, {altitudeAngle: PI / 4, azimuthAngle: 0}],
      [{tiltX: -45}, {altitudeAngle: PI / 4, azimuthAngle: PI}],
      [{tiltY: 45}, {altitudeAngle: PI / 4, azimuthAngle: PI / 2}],
    ];
    for (const [options, expected] of cases) {
      const event = new PointerEvent('pointermove', options);
      expect([event.altitudeAngle, event.azimuthAngle]).toEqual([
        expected.altitudeAngle,
        expected.azimuthAngle,
      ]);
    }
  });

  it('computes the tilt from the angles', () => {
    const cases: Array<[PointerEventInit, number, number]> = [
      [{altitudeAngle: 0, azimuthAngle: 0}, 90, 0],
      [{altitudeAngle: PI / 4, azimuthAngle: 0}, 45, 0],
      [{altitudeAngle: PI / 2, azimuthAngle: 0}, 0, 0],
      [{altitudeAngle: 0, azimuthAngle: PI / 2}, 0, 90],
      [{altitudeAngle: PI / 4, azimuthAngle: PI / 2}, 0, 45],
      [{altitudeAngle: 0, azimuthAngle: PI}, -90, 0],
      [{altitudeAngle: PI / 4, azimuthAngle: PI}, -45, 0],
      [{altitudeAngle: 0, azimuthAngle: (3 * PI) / 2}, 0, -90],
      [{altitudeAngle: PI / 4, azimuthAngle: (3 * PI) / 2}, 0, -45],
      [{altitudeAngle: PI / 4}, 45, 0],
      [{azimuthAngle: PI}, 0, 0],
      // Upright, so there is no direction. The integers have no -0.
      [{altitudeAngle: PI / 2, azimuthAngle: PI}, 0, 0],
    ];
    for (const [options, tiltX, tiltY] of cases) {
      const event = new PointerEvent('pointermove', options);
      expect([options, event.tiltX, event.tiltY]).toEqual([
        options,
        tiltX,
        tiltY,
      ]);
      expect(Object.is(event.tiltX, -0)).toBe(false);
      expect(Object.is(event.tiltY, -0)).toBe(false);
    }
  });

  it('converts the orientation of a pen that tilts in both directions', () => {
    const altitudeAngle = Math.atan(Math.SQRT1_2);
    for (const [tilt, azimuthAngle] of [
      [45, PI / 4],
      [-45, (5 * PI) / 4],
    ]) {
      const fromTilt = new PointerEvent('pointermove', {
        tiltX: tilt,
        tiltY: tilt,
      });
      expect(fromTilt.altitudeAngle).toBeCloseTo(altitudeAngle, 10);
      expect(fromTilt.azimuthAngle).toBeCloseTo(azimuthAngle, 10);

      const fromAngles = new PointerEvent('pointermove', {
        altitudeAngle,
        azimuthAngle,
      });
      expect([fromAngles.tiltX, fromAngles.tiltY]).toEqual([tilt, tilt]);
    }
  });

  it('keeps the tilt and the angles when both are given', () => {
    const event = new PointerEvent('pointermove', {
      tiltX: 10,
      azimuthAngle: 1,
    });
    expect(event.tiltX).toBe(10);
    expect(event.tiltY).toBe(0);
    expect(event.altitudeAngle).toBe(PI / 2);
    expect(event.azimuthAngle).toBe(1);

    const other = new PointerEvent('pointermove', {
      tiltY: 10,
      altitudeAngle: 1,
    });
    expect(other.tiltX).toBe(0);
    expect(other.tiltY).toBe(10);
    expect(other.altitudeAngle).toBe(1);
    expect(other.azimuthAngle).toBe(0);
  });

  it('takes its options', () => {
    const options = {
      pointerId: 5,
      pointerType: 'pen',
      isPrimary: true,
      persistentDeviceId: 3,
      width: 12.5,
      height: 11,
      pressure: 0.25,
      tangentialPressure: 0.5,
      twist: 90,
      clientX: 7,
      button: 5,
      buttons: 32,
    };
    const event = new PointerEvent('pointermove', options);
    for (const key of Object.keys(options)) {
      expect([key, untyped(event)[key]]).toEqual([key, options[key]]);
    }
  });

  it('has enumerable attributes and methods', () => {
    const keys: Set<string> = new Set();
    for (const key in new PointerEvent('pointermove')) {
      keys.add(key);
    }
    const expected = [
      'altitudeAngle',
      'azimuthAngle',
      'getCoalescedEvents',
      'getPredictedEvents',
      'height',
      'isPrimary',
      'persistentDeviceId',
      'pointerId',
      'pointerType',
      'pressure',
      'tangentialPressure',
      'tiltX',
      'tiltY',
      'twist',
      'width',
    ];
    expect(expected.filter(key => !keys.has(key))).toEqual([]);
  });

  it('returns copies of the coalesced and predicted events', () => {
    const coalesced = new PointerEvent('pointermove', {clientX: 1});
    const predicted = new PointerEvent('pointermove', {clientX: 2});
    const coalescedEvents = [coalesced];
    const event = new PointerEvent('pointermove', {
      coalescedEvents,
      predictedEvents: untyped(new Set([predicted])),
    });
    coalescedEvents.pop();
    event.getCoalescedEvents().pop();
    expect(event.getCoalescedEvents()).toEqual([coalesced]);
    expect(event.getCoalescedEvents()[0]).toBe(coalesced);
    expect(event.getPredictedEvents()[0]).toBe(predicted);
  });

  it('only accepts lists of pointer events', () => {
    for (const list of [null, 123, {}, 'abc', [{}], [new Event('custom')]]) {
      expect(
        getErrorName(
          () => new PointerEvent('custom', untyped({coalescedEvents: list})),
        ),
      ).toBe('TypeError');
      expect(
        getErrorName(
          () => new PointerEvent('custom', untyped({predictedEvents: list})),
        ),
      ).toBe('TypeError');
    }
  });

  it('can be dispatched', () => {
    const target = new EventTarget();
    const listener = jest.fn();
    target.addEventListener('pointerdown', listener);
    const event = new PointerEvent('pointerdown', {cancelable: true});
    listener.mockImplementation(received => {
      received.preventDefault();
    });
    expect(target.dispatchEvent(event)).toBe(false);
    expect(listener.mock.lastCall[0]).toBe(event);
    expect(event.target).toBe(target);
  });
});

describe('navigator.maxTouchPoints', () => {
  it('is a number', () => {
    expect(typeof untyped(navigator).maxTouchPoints).toBe('number');
  });
});
