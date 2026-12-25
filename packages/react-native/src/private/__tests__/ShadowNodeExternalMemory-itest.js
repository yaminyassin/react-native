/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_mode *
 * @fantom_disable_coverage
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {Node} from '../../../Libraries/Renderer/shims/ReactNativeTypes';
import type {HostInstance} from 'react-native';

import {getFabricUIManager} from '../../../Libraries/ReactNative/FabricUIManager';
import {getNodeFromPublicInstance} from '../../../Libraries/ReactNative/ReactFabricPublicInstance/ReactFabricPublicInstance';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {useState} from 'react';
import {View} from 'react-native';

// These must match `kCreatedShadowNodeNativeMemory`, `kClonedChildNativeMemory`
// and `kClonedChildrenPerReport` in UIManagerBinding.cpp.
const CREATED_SHADOW_NODE_NATIVE_MEMORY = 2048;
const CLONED_CHILD_NATIVE_MEMORY = 1024;
const CLONED_CHILDREN_PER_REPORT = 8;

function getHermesStat(name: string): number {
  const stats = nullthrows(
    nullthrows(global.HermesInternal).getInstrumentedStats,
  )();
  const value = stats[name];
  if (typeof value !== 'number') {
    throw new Error(`Expected ${name} to be a number`);
  }
  return value;
}

function getExternalMemoryAfterGC(): number {
  global.gc();
  return getHermesStat('js_externalBytes');
}

function createViews(
  count: number,
  ref?: (instance: HostInstance | null) => void,
): ReadonlyArray<React.Node> {
  return Array.from({length: count}, (_, i) => <View key={i} ref={ref} />);
}

function collectNode(
  nodes: Array<Node>,
): (instance: HostInstance | null) => void {
  return instance => {
    if (instance != null) {
      nodes.push(nullthrows(getNodeFromPublicInstance(instance)));
    }
  };
}

let setBarWidth: (width: number) => void;

function Bar(): React.Node {
  const [width, setWidth] = useState(0);
  setBarWidth = setWidth;
  return <View style={{width}} />;
}

// Renders the element and changes `Bar` in it `updates` times. Returns how much
// external memory the unchanged children report that were cloned meanwhile and
// are still alive.
function getExternalMemoryOfClonedChildren(
  element: React.MixedElement,
  depthOfBar: number,
  updates: number,
): number {
  const root = Fantom.createRoot();
  Fantom.runTask(() => {
    root.render(element);
  });
  const mounted = getExternalMemoryAfterGC();
  for (let i = 1; i <= updates; i++) {
    Fantom.runTask(() => {
      setBarWidth(i);
    });
  }
  const updated = getExternalMemoryAfterGC();
  Fantom.runTask(() => {
    root.destroy();
  });

  // React replaced `Bar` and its ancestors with clones, which don't report
  // themselves.
  const replaced = (depthOfBar + 1) * CREATED_SHADOW_NODE_NATIVE_MEMORY;
  return updated - (mounted - replaced);
}

function expectClonedChildren(externalMemory: number, count: number): void {
  // Clones are reported in groups, so a part of the last group can be missing,
  // or come from an earlier update.
  const tolerance = CLONED_CHILDREN_PER_REPORT * CLONED_CHILD_NATIVE_MEMORY;
  const expected = count * CLONED_CHILD_NATIVE_MEMORY;
  expect(externalMemory).toBeGreaterThan(expected - tolerance);
  expect(externalMemory).toBeLessThan(expected + tolerance);
}

describe('shadow node external memory', () => {
  it('reports the native memory of created shadow nodes to the GC until they are collected', () => {
    const before = getExternalMemoryAfterGC();

    let root: ?Fantom.Root = Fantom.createRoot();
    Fantom.runTask(() => {
      nullthrows(root).render(
        <View>
          {Array.from({length: 100}, (_, i) => (
            <View key={i} />
          ))}
        </View>,
      );
    });

    // The 100 children and their parent are alive, so their native memory
    // stays reported after a GC.
    expect(getExternalMemoryAfterGC() - before).toBeGreaterThanOrEqual(
      101 * CREATED_SHADOW_NODE_NATIVE_MEMORY,
    );

    Fantom.runTask(() => {
      nullthrows(root).destroy();
    });
    root = null;

    // Once the tree is unmounted and collected, its memory isn't reported
    // anymore.
    expect(getExternalMemoryAfterGC() - before).toBeLessThan(
      CREATED_SHADOW_NODE_NATIVE_MEMORY,
    );
  });

  it('reports the native memory of unchanged children that are cloned with their parent', () => {
    const element = (
      <View>
        <Bar />
        {createViews(100)}
      </View>
    );

    expectClonedChildren(getExternalMemoryOfClonedChildren(element, 1, 1), 100);
    // The clones of earlier updates are collected.
    expectClonedChildren(
      getExternalMemoryOfClonedChildren(element, 1, 20),
      100,
    );
  });

  it('reports the unchanged children of nested parents that have few of them', () => {
    let element: React.MixedElement = <Bar />;
    for (let i = 0; i < 40; i++) {
      element = (
        <View>
          {createViews(3)}
          {element}
        </View>
      );
    }

    expectClonedChildren(
      getExternalMemoryOfClonedChildren(element, 40, 1),
      120,
    );
  });

  it('does not report the clones of one parent on another one', () => {
    const {appendChild, cloneNodeWithNewChildren} =
      nullthrows(getFabricUIManager());
    const parents: Array<Node> = [];
    const listChildren: Array<Node> = [];
    const rowChildren: Array<Node> = [];
    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <>
          <View ref={collectNode(parents)}>
            {createViews(100, collectNode(listChildren))}
          </View>
          <View ref={collectNode(parents)}>
            {createViews(10, collectNode(rowChildren))}
          </View>
        </>,
      );
    });
    const before = getExternalMemoryAfterGC();

    // React appends all children of a parent in a row. This fills two parents
    // in turns.
    const newParents = parents.map(node => cloneNodeWithNewChildren(node));
    const [newList, newRow] = newParents;
    appendChild(newRow, rowChildren[0]);
    listChildren.forEach(child => {
      appendChild(newList, child);
    });
    rowChildren.slice(1).forEach(child => {
      appendChild(newRow, child);
    });

    // Each parent can also report a part of a group of the other one.
    const reportedClones =
      (getExternalMemoryAfterGC() - before) / CLONED_CHILD_NATIVE_MEMORY;
    expect(reportedClones).toBeGreaterThan(110 - CLONED_CHILDREN_PER_REPORT);
    expect(reportedClones).toBeLessThan(110 + 2 * CLONED_CHILDREN_PER_REPORT);
    // Keeps the new parents alive until here.
    expect(newParents.length).toBe(2);

    Fantom.runTask(() => {
      root.destroy();
    });
  });

  it('does not report children that React clones itself', () => {
    const root = Fantom.createRoot();
    const render = (width: number) => {
      Fantom.runTask(() => {
        root.render(
          <View>
            {Array.from({length: 100}, (_, i) => (
              <View key={i} style={{width}} />
            ))}
          </View>,
        );
      });
    };
    render(1);
    render(2);
    const before = getExternalMemoryAfterGC();

    render(3);
    expect(getExternalMemoryAfterGC()).toBe(before);

    Fantom.runTask(() => {
      root.destroy();
    });
  });

  it('collects the clones of frequent small updates before the JS heap grows', () => {
    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <View>
          <Bar />
          {createViews(300)}
        </View>,
      );
    });
    global.gc();
    const before = getHermesStat('js_numGCs');

    // The updates clone 6,000 children, which take about 6 MB.
    for (let i = 1; i <= 20; i++) {
      Fantom.runTask(() => {
        setBarWidth(i);
      });
    }

    expect(getHermesStat('js_numGCs')).toBeGreaterThan(before);

    Fantom.runTask(() => {
      root.destroy();
    });
  });
});
