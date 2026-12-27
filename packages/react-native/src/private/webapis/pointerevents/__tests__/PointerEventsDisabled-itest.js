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

import LegacySyntheticEvent from '../../../renderer/events/LegacySyntheticEvent';
import {EVENT_TARGET_LISTENER_ADDED_KEY} from '../../dom/events/internals/EventTargetInternals';
import ReactNativeDocument from '../../dom/nodes/ReactNativeDocument';
import ReactNativeElement from '../../dom/nodes/ReactNativeElement';
import NativePointerEvents from '../specs/NativePointerEvents';
import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {createRef} from 'react';
import {View} from 'react-native';

// `enableSharedPointerEventsBackend` is off by default, and then nothing of it
// may be there that an application could take for support.
describe('pointer events without the shared backend', () => {
  it('have no globals', () => {
    for (const name of [
      'UIEvent',
      'MouseEvent',
      'PointerEvent',
      'onpointerdown',
    ]) {
      expect(name in globalThis).toBe(false);
    }
    expect('maxTouchPoints' in globalThis.navigator).toBe(false);
  });

  it('add nothing to elements and documents', () => {
    for (const {prototype} of [ReactNativeDocument, ReactNativeElement]) {
      expect('onpointerdown' in prototype).toBe(false);
      expect(EVENT_TARGET_LISTENER_ADDED_KEY in prototype).toBe(false);
      expect(Object.hasOwn(prototype, 'setPointerCapture')).toBe(false);
    }
  });

  it('have no native module', () => {
    expect(NativePointerEvents).toBe(null);
  });

  it('have the same event objects as other events', () => {
    const node = createRef<HostInstance>();
    const events: Array<interface {}> = [];
    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <View
          ref={node}
          onPointerDown={event => {
            events.push(event, event.nativeEvent);
          }}
        />,
      );
    });
    Fantom.dispatchNativeEvent(node, 'onPointerDown', {clientX: 5});
    expect(events.length).toBe(2);
    expect(events[0]).toBeInstanceOf(LegacySyntheticEvent);
    expect(Object.getPrototypeOf(events[1])).toBe(Object.prototype);
    root.destroy();
  });
});
