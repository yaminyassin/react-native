/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import * as Fantom from '@react-native/fantom';

/**
 * One event of a log, reduced to what the invariants read.
 */
export type LoggedEvent = Readonly<{
  type: Fantom.PointerEventName,
  target: string,
  pointerId: number,
  pointerType?: string,
  isPrimary?: boolean,
  buttons?: number,
  /**
   * Where the pointer was, in the coordinates of the surface. The events of
   * one sample share it. Two moves are told apart by it.
   */
  x?: number,
  y?: number,
  /**
   * The time of the sample the event was derived from. The events of one
   * sample share it.
   */
  sample?: number,
}>;

/**
 * One event per group of deliveries of the same event.
 */
export function toLoggedEvents(
  deliveries: ReadonlyArray<Fantom.PointerEventDelivery>,
): Array<LoggedEvent> {
  const events: Array<LoggedEvent> = [];
  let lastEventId = -1;
  for (const delivery of deliveries) {
    if (delivery.eventId !== lastEventId) {
      lastEventId = delivery.eventId;
      events.push({
        type: delivery.type,
        target: delivery.target,
        pointerId: delivery.fields.pointerId,
        pointerType: delivery.fields.pointerType,
        isPrimary: delivery.fields.isPrimary,
        buttons: delivery.fields.buttons,
        x: delivery.fields.clientX,
        y: delivery.fields.clientY,
        sample: delivery.timeStamp,
      });
    }
  }
  return events;
}

export function nativeToLoggedEvents(
  records: ReadonlyArray<Fantom.NativePointerEventRecord>,
): Array<LoggedEvent> {
  return records.map(record => ({
    type: record.type,
    target: record.target,
    pointerId: record.fields.pointerId,
    pointerType: record.fields.pointerType,
    isPrimary: record.fields.isPrimary,
    buttons: record.fields.buttons,
    x: record.fields.clientX,
    y: record.fields.clientY,
    sample: record.timeStamp,
  }));
}

function describeEvent(event: LoggedEvent, index: number): string {
  return `#${index} ${event.type}@${event.target} (pointer ${event.pointerId})`;
}

/**
 * Every pointerenter of a node is followed by one pointerleave before the
 * next pointerenter, and no node is left that was not entered.
 *
 * The log is taken to end with every pointer off the surface, so no node may
 * still be entered. A node in `removed` is exempt: a node that was removed
 * while entered is not told that the pointer left. Pass
 * `endsOffSurface: false` for a log that ends with a pointer on the surface.
 */
export function checkEnterLeaveBalance(
  log: ReadonlyArray<LoggedEvent>,
  options?: {endsOffSurface?: boolean, removed?: ReadonlyArray<string>},
): Array<string> {
  const violations: Array<string> = [];
  const entered: Set<string> = new Set();
  log.forEach((event, index) => {
    const key = `${event.pointerId}/${event.target}`;
    if (event.type === 'pointerenter') {
      if (entered.has(key)) {
        violations.push(`${describeEvent(event, index)}: entered twice`);
      }
      entered.add(key);
    } else if (event.type === 'pointerleave') {
      if (!entered.has(key)) {
        violations.push(`${describeEvent(event, index)}: left but not entered`);
      }
      entered.delete(key);
    }
  });
  if (options?.endsOffSurface !== false) {
    for (const key of entered) {
      const [pointerId, target] = key.split('/');
      if (options?.removed?.includes(target) !== true) {
        violations.push(
          `pointer ${pointerId}: ${target} is still entered at the end`,
        );
      }
    }
  }
  return violations;
}

/**
 * A node that follows the hover of a pointer with pointerover and pointerout
 * listeners is not left hovered when the pointer leaves it: by the time its
 * pointerleave runs, the last pointerover it heard was closed by a
 * pointerout.
 *
 * With `alternate`, pointerover and pointerout also alternate for each
 * pointer: no pointerover while the pointer is over a node, and no pointerout
 * while it is over none. That holds as long as no node is removed under the
 * pointer. After a removal the next pointerover comes with no pointerout
 * before it, as in a browser.
 *
 * `removed` names the nodes that were removed in the sequence. An ancestor
 * hears the pointerover of such a node and may hear no pointerout for it.
 */
export function checkOverOutPairing(
  deliveries: ReadonlyArray<Fantom.PointerEventDelivery>,
  options?: {alternate?: boolean, removed?: ReadonlyArray<string>},
): Array<string> {
  const violations: Array<string> = [];
  const hovered: Set<string> = new Set();
  // For `alternate`: the pointers that are over a node, by event and not by
  // listener.
  const over: Set<number> = new Set();
  let lastEventId = -1;
  deliveries.forEach((delivery, index) => {
    const pointerId = delivery.fields.pointerId;
    const key = `${pointerId}/${delivery.currentTarget}`;
    const isNewEvent = delivery.eventId !== lastEventId;
    lastEventId = delivery.eventId;
    if (delivery.type === 'pointerover') {
      if (options?.removed?.includes(delivery.target) === true) {
        hovered.delete(key);
      } else {
        hovered.add(key);
      }
      if (options?.alternate === true && isNewEvent) {
        if (over.has(pointerId)) {
          violations.push(
            `#${index} pointerover@${delivery.target} (pointer ${pointerId}): no pointerout since the last pointerover`,
          );
        }
        over.add(pointerId);
      }
    } else if (delivery.type === 'pointerout') {
      hovered.delete(key);
      if (options?.alternate === true && isNewEvent) {
        if (!over.has(pointerId)) {
          violations.push(
            `#${index} pointerout@${delivery.target} (pointer ${pointerId}): no pointerover before it`,
          );
        }
        over.delete(pointerId);
      }
    } else if (
      delivery.type === 'pointerleave' &&
      delivery.target === delivery.currentTarget &&
      hovered.has(key)
    ) {
      violations.push(
        `#${index} pointerleave@${delivery.target} (pointer ${pointerId}): the node heard a pointerover and no pointerout after it`,
      );
    }
  });
  return violations;
}

/**
 * Every pointerdown of a pointer is followed by exactly one pointerup or
 * pointercancel before its next pointerdown.
 */
export function checkPressesEnd(
  log: ReadonlyArray<LoggedEvent>,
): Array<string> {
  const violations: Array<string> = [];
  const pressed: Set<number> = new Set();
  log.forEach((event, index) => {
    if (event.type === 'pointerdown') {
      if (pressed.has(event.pointerId)) {
        violations.push(`${describeEvent(event, index)}: already pressed`);
      }
      pressed.add(event.pointerId);
    } else if (event.type === 'pointerup' || event.type === 'pointercancel') {
      if (!pressed.has(event.pointerId)) {
        violations.push(`${describeEvent(event, index)}: no press to end`);
      }
      pressed.delete(event.pointerId);
    }
  });
  for (const pointerId of pressed) {
    violations.push(`pointer ${pointerId}: its press never ended`);
  }
  return violations;
}

/**
 * A pointer that no node captured acts on what is under it. `nodes` has the node
 * at each `x`.
 */
export function checkTargets(
  log: ReadonlyArray<LoggedEvent>,
  nodes: ReadonlyMap<number, string>,
): Array<string> {
  const violations: Array<string> = [];
  const captured: Set<number> = new Set();
  log.forEach((event, index) => {
    if (event.type === 'gotpointercapture') {
      captured.add(event.pointerId);
    } else if (event.type === 'lostpointercapture') {
      captured.delete(event.pointerId);
    } else if (
      (event.type === 'pointerdown' ||
        event.type === 'pointermove' ||
        event.type === 'pointerup') &&
      !captured.has(event.pointerId)
    ) {
      const node = event.x == null ? null : nodes.get(event.x);
      if (event.target !== node) {
        violations.push(
          `${describeEvent(event, index)}: the pointer is over ${String(node)}`,
        );
      }
    }
  });
  return violations;
}

/**
 * gotpointercapture and lostpointercapture pair up, a node gets the capture
 * only while the pointer is pressed, while a node holds the capture the
 * pointer's down, move, up and cancel go to that node, and the capture is
 * lost right after the press ends: the lostpointercapture is the next event
 * of the pointer after its pointerup or pointercancel.
 *
 * `removed` names the nodes that were removed in the sequence. Such a node
 * loses the capture at the document, the events it would have received go to
 * an ancestor, and when it was removed before it got the capture, the
 * lostpointercapture at the document is all that is left of it. With a
 * removal the check therefore lets a lostpointercapture at the document
 * through that has no gotpointercapture before it, wherever it comes: one that
 * an engine sends for no reason is not caught here.
 */
export function checkCapturePairing(
  log: ReadonlyArray<LoggedEvent>,
  options?: {removed?: ReadonlyArray<string>},
): Array<string> {
  const violations: Array<string> = [];
  const removed = options?.removed ?? [];
  const capture: Map<number, string> = new Map();
  const pressed: Set<number> = new Set();
  // The pointers whose press ended while a node held their capture.
  const ended: Set<number> = new Set();
  log.forEach((event, index) => {
    const holder = capture.get(event.pointerId);
    if (ended.has(event.pointerId) && event.type !== 'lostpointercapture') {
      violations.push(
        `${describeEvent(event, index)}: ${String(holder)} did not lose the capture right after the press ended`,
      );
      ended.delete(event.pointerId);
    }
    if (event.type === 'pointerdown') {
      pressed.add(event.pointerId);
    }
    if (event.type === 'gotpointercapture') {
      if (holder != null) {
        violations.push(
          `${describeEvent(event, index)}: ${holder} did not lose the capture first`,
        );
      }
      if (!pressed.has(event.pointerId)) {
        violations.push(
          `${describeEvent(event, index)}: the pointer is not pressed`,
        );
      }
      capture.set(event.pointerId, event.target);
    } else if (event.type === 'lostpointercapture') {
      if (holder == null) {
        // The gotpointercapture of a removed node is dropped.
        if (event.target !== 'document' || removed.length === 0) {
          violations.push(
            `${describeEvent(event, index)}: nothing was captured`,
          );
        }
      } else if (
        event.target !== holder &&
        !(event.target === 'document' && removed.includes(holder))
      ) {
        violations.push(
          `${describeEvent(event, index)}: the capture was held by ${holder}`,
        );
      }
      capture.delete(event.pointerId);
      ended.delete(event.pointerId);
    } else if (
      holder != null &&
      (event.type === 'pointerdown' ||
        event.type === 'pointermove' ||
        event.type === 'pointerup' ||
        event.type === 'pointercancel') &&
      event.target !== holder &&
      !removed.includes(holder)
    ) {
      violations.push(
        `${describeEvent(event, index)}: the capture is held by ${holder}`,
      );
    }
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      pressed.delete(event.pointerId);
      if (capture.has(event.pointerId)) {
        ended.add(event.pointerId);
      }
    }
  });
  for (const pointerId of ended) {
    violations.push(
      `pointer ${pointerId}: ${capture.get(pointerId) ?? 'a node'} still holds the capture after the press ended`,
    );
  }
  return violations;
}

/**
 * The first touch that goes down while no other touch is down is the primary
 * pointer, at most one touch that is down is primary, and a touch keeps its
 * primary flag for the whole press.
 */
export function checkPrimaryTouch(
  log: ReadonlyArray<LoggedEvent>,
): Array<string> {
  const violations: Array<string> = [];
  const down: Map<number, boolean> = new Map();
  log.forEach((event, index) => {
    if (event.pointerType !== 'touch') {
      return;
    }
    const isPrimary = event.isPrimary === true;
    if (event.type === 'pointerdown') {
      const primaries = Array.from(down.values()).filter(Boolean).length;
      if (isPrimary && primaries > 0) {
        violations.push(
          `${describeEvent(event, index)}: another touch is already primary`,
        );
      }
      if (!isPrimary && down.size === 0) {
        violations.push(
          `${describeEvent(event, index)}: the first touch down is not primary`,
        );
      }
      down.set(event.pointerId, isPrimary);
    } else {
      const wasPrimary = down.get(event.pointerId);
      if (wasPrimary != null && wasPrimary !== isPrimary) {
        violations.push(
          `${describeEvent(event, index)}: the primary flag changed in a press`,
        );
      }
      if (event.type === 'pointerup' || event.type === 'pointercancel') {
        down.delete(event.pointerId);
      }
    }
  });
  return violations;
}

/**
 * `buttons` is not 0 on a pointerdown and is 0 on a pointerup.
 */
export function checkButtons(log: ReadonlyArray<LoggedEvent>): Array<string> {
  const violations: Array<string> = [];
  log.forEach((event, index) => {
    if (event.type === 'pointerdown' && event.buttons === 0) {
      violations.push(`${describeEvent(event, index)}: buttons is 0`);
    } else if (event.type === 'pointerup' && event.buttons !== 0) {
      violations.push(
        `${describeEvent(event, index)}: buttons is ${String(event.buttons)}`,
      );
    }
  });
  return violations;
}

function line(event: LoggedEvent): string {
  return `${event.pointerId} ${event.type}@${event.target}`;
}

function describeSample(event: LoggedEvent): string {
  return event.type === 'pointermove' && event.x != null
    ? `${line(event)} at ${String(event.x)},${String(event.y)}`
    : line(event);
}

function isSameEvent(a: LoggedEvent, b: LoggedEvent): boolean {
  return (
    line(a) === line(b) &&
    // Two moves are the same one when they are at the same point and come
    // from the same sample.
    (a.type !== 'pointermove' ||
      (a.x === b.x &&
        a.y === b.y &&
        (a.sample == null || b.sample == null || a.sample === b.sample)))
  );
}

/**
 * Whether a move may be missing from what JavaScript receives: the next event of
 * its pointer is a move at the same target with the same buttons, and the only
 * event of its sample. The newer one then stands for both.
 */
function mayBeMerged(
  event: LoggedEvent,
  next: ?LoggedEvent,
  afterNext: ?LoggedEvent,
): boolean {
  return (
    event.type === 'pointermove' &&
    next?.type === 'pointermove' &&
    next.target === event.target &&
    next.buttons === event.buttons &&
    next.sample !== event.sample &&
    next.sample !== afterNext?.sample
  );
}

function compareLogs(
  jsLog: ReadonlyArray<LoggedEvent>,
  nativeLog: ReadonlyArray<LoggedEvent>,
  mayBeMissing: ReadonlySet<LoggedEvent>,
): Array<string> {
  let next = 0;
  for (const event of nativeLog) {
    if (next < jsLog.length && isSameEvent(jsLog[next], event)) {
      next++;
    } else if (!mayBeMissing.has(event)) {
      return [
        `native observers saw ${describeSample(event)}, JavaScript received ${next < jsLog.length ? describeSample(jsLog[next]) : 'nothing'} in its place`,
      ];
    }
  }
  if (next < jsLog.length) {
    return [
      `JavaScript received ${describeSample(jsLog[next])} at a point where native observers had not seen it`,
    ];
  }
  return [];
}

/**
 * JavaScript receives the stream that native observers see, cut down to what
 * its listeners hear: the same events in the same order. Only a move may be
 * missing, when a newer one of the same pointer stands for it. The newer one
 * then takes its place among the moves of other pointers.
 *
 * `nativeLog` is everything the observers saw. `hears` says whether a
 * JavaScript listener hears an event of that type at that target.
 */
export function checkOneStream(
  jsLog: ReadonlyArray<LoggedEvent>,
  nativeLog: ReadonlyArray<LoggedEvent>,
  hears: (type: Fantom.PointerEventName, target: string) => boolean,
): Array<string> {
  const isHeard = (event: LoggedEvent) => hears(event.type, event.target);
  const isNoMove = (event: LoggedEvent) => event.type !== 'pointermove';
  const violations = compareLogs(
    jsLog.filter(isNoMove),
    nativeLog.filter(event => isHeard(event) && isNoMove(event)),
    new Set(),
  );
  for (const pointerId of new Set(nativeLog.map(event => event.pointerId))) {
    const isOfPointer = (event: LoggedEvent) => event.pointerId === pointerId;
    const log = nativeLog.filter(isOfPointer);
    violations.push(
      ...compareLogs(
        jsLog.filter(isOfPointer),
        log.filter(isHeard),
        new Set(
          log.filter((event, index) =>
            mayBeMerged(event, log[index + 1], log[index + 2]),
          ),
        ),
      ),
    );
  }
  return violations.slice(0, 1);
}

/**
 * What listeners of a subset of the event types receive is what listeners
 * of every type receive, with the other types taken out.
 */
export function checkFilterProjection(
  fullLog: ReadonlyArray<LoggedEvent>,
  filteredLog: ReadonlyArray<LoggedEvent>,
  types: ReadonlyArray<Fantom.PointerEventName>,
): Array<string> {
  const projected = fullLog
    .filter(event => types.includes(event.type))
    .map(line);
  const filtered = filteredLog.map(line);
  const length = Math.max(projected.length, filtered.length);
  for (let index = 0; index < length; index++) {
    if (projected[index] !== filtered[index]) {
      return [
        `event ${index}: the full log has ${projected[index] ?? 'nothing'}, the filtered log has ${filtered[index] ?? 'nothing'}`,
      ];
    }
  }
  return [];
}
