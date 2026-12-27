/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {RootTag} from '../../../packages/react-native/Libraries/TurboModule/RCTExport';

import NativeFantom from '../../../packages/react-native/src/private/testing/fantom/specs/NativeFantom';
import {runWithUIThreadRole} from './NativeEventLog';

export interface NodeLike {
  readonly nodeType: number;
}

export type NodeOrRef = NodeLike | Readonly<{current: ?NodeLike}>;

export function getNode(nodeOrRef: NodeOrRef): NodeLike {
  const node = 'nodeType' in nodeOrRef ? nodeOrRef : nodeOrRef.current;
  if (node == null) {
    throw new TypeError('Could not get node from ref');
  }
  return node;
}

/**
 * What `Root.destroy()` calls. Modules that most tests do not use add their
 * function when they are loaded, so that no other test has to load them.
 */
export const rootCleanups: Set<(surfaceId: RootTag) => void> = new Set();

/**
 * Runs `task` as the UI thread and hands the events it queued to JavaScript,
 * which sees them once the work loop runs.
 */
export function runOnUIThread(task: () => void): void {
  runWithUIThreadRole(task);
  NativeFantom.flushEventQueue();
}
