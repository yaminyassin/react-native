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

import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {View} from 'react-native';

let root: ReturnType<typeof Fantom.createRoot>;
let pointer: ReturnType<typeof Fantom.createPointer>;
let step = 0;

const listener = () => {};

/**
 * Two views next to each other, in 20 others.
 */
function createViews(
  listeners: Readonly<{
    onClick?: () => void,
    onPointerEnter?: () => void,
    onPointerMove?: () => void,
  }>,
): React.MixedElement {
  let views: React.MixedElement = (
    <>
      <View {...listeners} collapsable={false} style={{height: 50}} />
      <View {...listeners} collapsable={false} style={{height: 50}} />
    </>
  );
  for (let i = 0; i < 20; i++) {
    views = (
      <View {...listeners} collapsable={false}>
        {views}
      </View>
    );
  }
  return views;
}

function setUp(pointerType: 'mouse' | 'touch', views: React.MixedElement) {
  root = Fantom.createRoot({viewportHeight: 100, viewportWidth: 100});
  Fantom.runTask(() => {
    root.render(views);
  });
  pointer = Fantom.createPointer(pointerType, {root});
}

function tearDown() {
  root.destroy();
}

function moveInView() {
  step++;
  pointer.moveTo(10 + (step % 50), 10);
  Fantom.runWorkLoop();
}

function moveToOtherView() {
  step++;
  pointer.moveTo(10, step % 2 === 0 ? 10 : 60);
  Fantom.runWorkLoop();
}

function click() {
  pointer.down(10, 10);
  pointer.up();
  Fantom.runWorkLoop();
}

Fantom.unstable_benchmark
  .suite('Pointer events', {minIterations: 1000})
  .test('move a finger, 21 listeners', moveInView, {
    beforeAll: () => {
      setUp('touch', createViews({onPointerMove: listener}));
      pointer.down(10, 10);
    },
    afterAll: tearDown,
  })
  .test('move a finger, no listeners', moveInView, {
    beforeAll: () => {
      setUp('touch', createViews({}));
      pointer.down(10, 10);
    },
    afterAll: tearDown,
  })
  .test('move a mouse to another view, 21 listeners', moveToOtherView, {
    beforeAll: () => {
      setUp('mouse', createViews({onPointerEnter: listener}));
    },
    afterAll: tearDown,
  })
  .test('move a mouse to another view, no listeners', moveToOtherView, {
    beforeAll: () => {
      setUp('mouse', createViews({}));
    },
    afterAll: tearDown,
  })
  .test('click with a finger, 21 listeners', click, {
    beforeAll: () => {
      setUp('touch', createViews({onClick: listener}));
    },
    afterAll: tearDown,
  });
