/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import NativeFantom from '../../../packages/react-native/src/private/testing/fantom/specs/NativeFantom';

/**
 * The fields of a pointer event, as a native listener and a JavaScript
 * listener read them.
 */
export type PointerEventFields = Readonly<{
  pointerId: number,
  pointerType: string,
  isPrimary: boolean,
  button: number,
  buttons: number,
  clientX: number,
  clientY: number,
  pageX: number,
  pageY: number,
  screenX: number,
  screenY: number,
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
  pressure: number,
  tangentialPressure: number,
  tiltX: number,
  tiltY: number,
  twist: number,
  detail: number,
  ctrlKey: boolean,
  shiftKey: boolean,
  altKey: boolean,
  metaKey: boolean,
}>;

/**
 * One event seen by a native event listener on the UI manager.
 */
export type NativeEventLogEntry = Readonly<{
  /**
   * The thread role that was current when the event reached the listener.
   */
  thread: 'ui' | 'js',
  /**
   * The native event name, for example `topPointerMove`.
   */
  type: string,
  /**
   * The native tag of the event target.
   */
  target: number,
  surfaceId: number,
  category: number,
  isUnique: boolean,
  /**
   * Present when the payload is a typed pointer event.
   */
  pointerEvent?: PointerEventFields,
  /**
   * With a typed pointer event: the time of the sample it was derived from.
   * The events of one sample share it.
   */
  timeStamp?: number,
}>;

// How many callers asked for the log and have not stopped it yet.
let recordingCount = 0;

// Entries taken from the native log that no caller has asked for yet.
let pendingEntries: Array<NativeEventLogEntry> = [];

// How many `runWithUIThreadRole` calls are running, one inside the other.
let uiThreadDepth = 0;

/**
 * Starts recording every event that reaches the native event listeners of the
 * UI manager. The log shows what native consumers observe, including while
 * JavaScript has not run.
 *
 * Every call needs a matching `stopNativeEventLog()`: the log runs until the
 * last caller stops it.
 */
export function startNativeEventLog(): void {
  if (recordingCount === 0) {
    NativeFantom.startNativeEventLog();
  }
  recordingCount++;
}

/**
 * Stops recording for one caller. When it was the last one, the entries that
 * were not taken are discarded.
 */
export function stopNativeEventLog(): void {
  if (recordingCount === 0) {
    return;
  }
  recordingCount--;
  if (recordingCount === 0) {
    NativeFantom.stopNativeEventLog();
    pendingEntries = [];
  }
}

/**
 * Returns the entries recorded since the last call and removes them from the
 * log. With `surfaceIds`, only the entries of those surfaces are returned and
 * removed, so that two recorders with a root each do not take each other's
 * events.
 */
export function takeNativeEventLog(
  surfaceIds?: ReadonlyArray<number>,
): Array<NativeEventLogEntry> {
  // $FlowFixMe[incompatible-type] The native module returns plain objects.
  const recorded: Array<NativeEventLogEntry> =
    NativeFantom.takeNativeEventLog();
  const entries = pendingEntries.concat(recorded);
  if (surfaceIds == null) {
    pendingEntries = [];
    return entries;
  }
  pendingEntries = entries.filter(
    entry => !surfaceIds.includes(entry.surfaceId),
  );
  return entries.filter(entry => surfaceIds.includes(entry.surfaceId));
}

/**
 * Runs `task` with the UI thread as the role recorded in the native event
 * log. Calls may be nested: the role goes back to JavaScript when the
 * outermost one returns.
 */
export function runWithUIThreadRole(task: () => void): void {
  if (recordingCount === 0) {
    task();
    return;
  }

  if (uiThreadDepth === 0) {
    NativeFantom.setNativeEventLogThreadRole('ui');
  }
  uiThreadDepth++;
  try {
    task();
  } finally {
    uiThreadDepth--;
    if (uiThreadDepth === 0) {
      NativeFantom.setNativeEventLogThreadRole('js');
    }
  }
}
