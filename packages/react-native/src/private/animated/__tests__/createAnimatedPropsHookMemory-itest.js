/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_mode *
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {Animated} from 'react-native';

type HitSlop = {top: number};

/**
 * Renders eight times with a new object, and returns the indices of those that
 * are still alive. The last three do not count because React and the effects of
 * the last render can keep them.
 */
function getLeakedObjects(
  createElement: (hitSlop: HitSlop) => React.MixedElement,
): ReadonlyArray<number> {
  const root = Fantom.createRoot();
  const weakRefs: Array<WeakRef<interface {}>> = [];

  for (let ii = 0; ii < 8; ii++) {
    Fantom.runTask(() => {
      const hitSlop = {top: ii};
      weakRefs.push(new WeakRef<interface {}>(hitSlop));
      root.render(createElement(hitSlop));
    });
  }
  Fantom.runTask(() => {
    global.gc();
  });

  const leaked: Array<number> = [];
  Fantom.runTask(() => {
    for (const [ii, weakRef] of weakRefs.slice(0, -3).entries()) {
      if (weakRef.deref() != null) {
        leaked.push(ii);
      }
    }
  });
  return leaked;
}

describe('Animated components do not keep objects of previous renders alive', () => {
  test('when every render needs new animated nodes', () => {
    expect(
      getLeakedObjects(hitSlop => (
        <Animated.View
          hitSlop={hitSlop}
          style={{opacity: new Animated.Value(1)}}
        />
      )),
    ).toEqual([]);
  });

  test('when the animated nodes stay the same', () => {
    const opacity = new Animated.Value(1);

    const leaked = getLeakedObjects(hitSlop => (
      <Animated.View hitSlop={hitSlop} style={{opacity}} />
    ));

    // In development, functions keep their whole scope alive, which includes the
    // props of the first render.
    expect(__DEV__ ? leaked.filter(ii => ii !== 0) : leaked).toEqual([]);
  });
});
