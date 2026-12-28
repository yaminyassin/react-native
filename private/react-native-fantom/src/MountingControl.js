/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {Root} from './index';

import NativeFantom from '../../../packages/react-native/src/private/testing/fantom/specs/NativeFantom';
import {runOnUIThread} from './FantomInternals';

/**
 * Stops mounting on a root: what React commits from now on is neither applied
 * to the views nor reported as mounted until `resumeMounting(root)`.
 *
 * On a device the UI thread keeps the tree it mounted last while JavaScript
 * has already committed a newer one. Fantom mounts as soon as JavaScript is
 * done, so that state never shows. With mounting paused, the rendered output
 * and the hit path of pointer input stay those of the tree that was mounted
 * when this was called, while `isConnected` and refs in JavaScript follow the
 * commits.
 *
 * What is held back is the mount itself and `UIManager::reportMount`, with
 * the mount hooks it calls (`UIManagerMountHook::shadowTreeDidMount`). Code on
 * the UI thread that follows the mounted tree through that hook stays on the
 * old tree. The revisions of the shadow tree are not held back: both the
 * current revision and the base revision of the mounting coordinator are
 * already the new tree.
 *
 * Call it between tasks, not from inside one.
 *
 * @example
 * ```
 * Fantom.pauseMounting(root);
 * Fantom.runTask(() => root.render(<View />));
 * // JavaScript has the new tree. The UI thread has the old one.
 * Fantom.resumeMounting(root);
 * ```
 */
export function pauseMounting(root: Root): void {
  NativeFantom.pauseMounting(root.getRootTag());
}

/**
 * Mounts everything that was committed on the root since
 * `pauseMounting(root)`, in order, and lets mounting go on as usual. The
 * mount runs on the UI thread: an event it causes there is recorded with that
 * thread and is queued for JavaScript.
 */
export function resumeMounting(root: Root): void {
  runOnUIThread(() => {
    NativeFantom.resumeMounting(root.getRootTag());
  });
}
