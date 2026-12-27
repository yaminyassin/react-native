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

import type {HostInstance} from 'react-native';

import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef} from 'react';
import {Animated} from 'react-native';

const getX = (ref: {current: HostInstance | null}) =>
  nullthrows(ref.current).getBoundingClientRect().x;

// The values that events change are committed at most every 100 ms, and at once
// when a touch or a pointer goes down. Some pointers do not send touch events,
// like a pen of Samsung whose button is pressed.
for (const emitTouchEvents of [false, true]) {
  for (const count of [1, 5, 23]) {
    it(`measures a view that follows the mouse, ${count} moves, touch events: ${String(emitTouchEvents)}`, () => {
      Fantom.unstable_produceFramesForDuration(200);
      const root = Fantom.createRoot({viewportWidth: 400, viewportHeight: 400});
      const x = new Animated.Value(0);
      const follower = createRef<HostInstance>();
      const measured: {[type: string]: number} = {};
      Fantom.runTask(() => {
        root.render(
          <Animated.View
            style={{width: 400, height: 400}}
            onPointerMove={Animated.event([{nativeEvent: {clientX: x}}], {
              useNativeDriver: true,
            })}
            onPointerDown={() => {
              measured.pointerdown = getX(follower);
            }}
            onClick={() => {
              measured.click = getX(follower);
            }}>
            <Animated.View
              ref={follower}
              style={{
                position: 'absolute',
                pointerEvents: 'none',
                width: 10,
                height: 10,
                transform: [{translateX: x}],
              }}
            />
          </Animated.View>,
        );
      });

      const mouse = Fantom.createPointer('mouse', {root, emitTouchEvents});
      for (let i = 1; i <= count; i++) {
        mouse.moveTo(i * 10, 200);
        Fantom.unstable_produceFramesForDuration(16);
        Fantom.runWorkLoop();
      }
      mouse.press();
      Fantom.runWorkLoop();
      mouse.release();
      Fantom.runWorkLoop();
      expect(measured).toEqual({pointerdown: count * 10, click: count * 10});
    });
  }
}
