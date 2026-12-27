/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {NodeOrRef} from './FantomInternals';
import type {NativeEventLogEntry, PointerEventFields} from './NativeEventLog';
import type {PointerEvent} from 'react-native';

import {getNode} from './FantomInternals';
import {
  startNativeEventLog,
  stopNativeEventLog,
  takeNativeEventLog,
} from './NativeEventLog';

export type PointerEventName =
  | 'pointerover'
  | 'pointerenter'
  | 'pointerdown'
  | 'pointermove'
  | 'pointerup'
  | 'pointercancel'
  | 'pointerout'
  | 'pointerleave'
  | 'gotpointercapture'
  | 'lostpointercapture'
  | 'click';

const POINTER_EVENT_NAMES: ReadonlyArray<PointerEventName> = [
  'pointerover',
  'pointerenter',
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'pointerout',
  'pointerleave',
  'gotpointercapture',
  'lostpointercapture',
  'click',
];

const PROP_NAMES: Readonly<Record<PointerEventName, string>> = {
  pointerover: 'onPointerOver',
  pointerenter: 'onPointerEnter',
  pointerdown: 'onPointerDown',
  pointermove: 'onPointerMove',
  pointerup: 'onPointerUp',
  pointercancel: 'onPointerCancel',
  pointerout: 'onPointerOut',
  pointerleave: 'onPointerLeave',
  gotpointercapture: 'onGotPointerCapture',
  lostpointercapture: 'onLostPointerCapture',
  click: 'onClick',
};

/**
 * The name each event type has in the formatted lines.
 */
export const POINTER_EVENT_SHORT_NAMES: Readonly<
  Record<PointerEventName, string>,
> = {
  pointerover: 'over',
  pointerenter: 'enter',
  pointerdown: 'down',
  pointermove: 'move',
  pointerup: 'up',
  pointercancel: 'cancel',
  pointerout: 'out',
  pointerleave: 'leave',
  gotpointercapture: 'got',
  lostpointercapture: 'lost',
  click: 'click',
};

const NATIVE_EVENT_NAMES: {[key: string]: PointerEventName} = {
  topPointerOver: 'pointerover',
  topPointerEnter: 'pointerenter',
  topPointerDown: 'pointerdown',
  topPointerMove: 'pointermove',
  topPointerUp: 'pointerup',
  topPointerCancel: 'pointercancel',
  topPointerOut: 'pointerout',
  topPointerLeave: 'pointerleave',
  topGotPointerCapture: 'gotpointercapture',
  topLostPointerCapture: 'lostpointercapture',
  topClick: 'click',
};

/**
 * Returns the name native code gives an event type, such as
 * `topPointerDown`.
 */
export function getNativePointerEventName(type: PointerEventName): string {
  return `top${PROP_NAMES[type].slice('on'.length)}`;
}

const RECORDED_FIELDS: ReadonlyArray<string> = [
  'pointerId',
  'pointerType',
  'isPrimary',
  'button',
  'buttons',
  'clientX',
  'clientY',
  'pageX',
  'pageY',
  'screenX',
  'screenY',
  'offsetX',
  'offsetY',
  'width',
  'height',
  'pressure',
  'tangentialPressure',
  'tiltX',
  'tiltY',
  'twist',
  'detail',
  'ctrlKey',
  'shiftKey',
  'altKey',
  'metaKey',
];

/**
 * One delivery of a pointer event to one JavaScript listener.
 */
export type PointerEventDelivery = Readonly<{
  type: PointerEventName,
  /**
   * The same number for every delivery of one event.
   */
  eventId: number,
  /**
   * Label of the event target, or `#<tag>` for a node without a label.
   */
  target: string,
  /**
   * Label of the node whose listener ran.
   */
  currentTarget: string,
  phase: 'capture' | 'target' | 'bubble',
  /**
   * `prop` for an `onPointer…` prop, `listener` for `addEventListener`.
   */
  via: 'prop' | 'listener',
  timeStamp: number,
  fields: PointerEventFields,
  /**
   * What `hasPointerCapture(pointerId)` returned on each watched node while
   * the listener ran, by label.
   */
  hasPointerCapture: Readonly<{[label: string]: boolean}>,
}>;

/**
 * One typed pointer event seen by a native listener.
 */
export type NativePointerEventRecord = Readonly<{
  type: PointerEventName,
  thread: 'ui' | 'js',
  target: string,
  /**
   * The time of the sample the event was derived from.
   */
  timeStamp: number,
  fields: PointerEventFields,
}>;

export type RecorderListenOptions = {
  /**
   * Event types to listen to. All of them by default.
   */
  types?: ReadonlyArray<PointerEventName>,
  /**
   * Also listens in the capture phase.
   */
  capture?: boolean,
  /**
   * Runs inside the listener after the delivery was recorded.
   */
  onEvent?: (delivery: PointerEventDelivery, event: RecordedEvent) => void,
};

/**
 * The parts of an event object that the recorder reads. Both the event given
 * to a prop and the one given to a listener have them.
 */
export type RecordedEvent = interface {
  readonly type: string,
  readonly target: unknown,
  readonly currentTarget: unknown,
  readonly eventPhase?: number,
  readonly timeStamp: number,
  readonly nativeEvent: {readonly [key: string]: unknown},
  stopPropagation(): void,
  preventDefault(): void,
};

type Handler = (event: RecordedEvent) => void;

type PropHandler = (event: PointerEvent) => void;

/**
 * The handler props a recorder returns for a view.
 */
export type PointerEventRecorderProps = {
  onPointerOver?: PropHandler,
  onPointerOverCapture?: PropHandler,
  onPointerEnter?: PropHandler,
  onPointerEnterCapture?: PropHandler,
  onPointerDown?: PropHandler,
  onPointerDownCapture?: PropHandler,
  onPointerMove?: PropHandler,
  onPointerMoveCapture?: PropHandler,
  onPointerUp?: PropHandler,
  onPointerUpCapture?: PropHandler,
  onPointerCancel?: PropHandler,
  onPointerCancelCapture?: PropHandler,
  onPointerOut?: PropHandler,
  onPointerOutCapture?: PropHandler,
  onPointerLeave?: PropHandler,
  onPointerLeaveCapture?: PropHandler,
  onGotPointerCapture?: PropHandler,
  onGotPointerCaptureCapture?: PropHandler,
  onLostPointerCapture?: PropHandler,
  onLostPointerCaptureCapture?: PropHandler,
  onClick?: PropHandler,
  onClickCapture?: PropHandler,
};

type CaptureProbe = {
  label: string,
  node: interface {hasPointerCapture(pointerId: number): boolean},
};

function getTagOfInstance(instance: unknown): number {
  if (instance != null && typeof instance === 'object') {
    // $FlowExpectedError[prop-missing] Public instances keep their native tag.
    const tag: unknown = instance.__nativeTag;
    if (typeof tag === 'number') {
      return tag;
    }
    // $FlowExpectedError[prop-missing] The document stands for the root.
    const rootTag: unknown = instance._rootTag;
    if (typeof rootTag === 'number') {
      return rootTag;
    }
  }
  return -1;
}

function copyFields(source: {
  readonly [key: string]: unknown,
}): PointerEventFields {
  const fields: {[key: string]: unknown} = {};
  for (const name of RECORDED_FIELDS) {
    fields[name] = source[name];
  }
  // $FlowFixMe[incompatible-indexer] Copied field by field from the event.
  // $FlowFixMe[incompatible-type]
  return fields;
}

/**
 * Records what JavaScript listeners and native listeners observe of pointer
 * input, so a test can compare the two logs and assert on every field.
 */
class PointerEventRecorder {
  #labels: Map<number, string> = new Map();
  #deliveries: Array<PointerEventDelivery> = [];
  #eventIds: WeakMap<interface {}, number> = new WeakMap();
  #nextEventId: number = 1;
  #captureProbes: Array<CaptureProbe> = [];
  #listening: Map<string, Set<PointerEventName>> = new Map();
  #removeListeners: Array<() => void> = [];
  #recordsNative: boolean = false;
  #surfaceIds: Array<number> = [];

  /**
   * Starts the native log. Call it before sending input.
   */
  startNativeLog(): void {
    startNativeEventLog();
    this.#recordsNative = true;
  }

  /**
   * Limits the native log of this recorder to the events of `root`, and of
   * the other roots given to this method. Without a root the recorder takes
   * the events of every surface.
   */
  observeRoot(root: interface {getRootTag(): unknown}): void {
    this.#surfaceIds.push(Number(root.getRootTag()));
  }

  /**
   * Gives a mounted node the label used for it in both logs.
   */
  name(nodeOrRef: NodeOrRef, label: string): void {
    this.#labels.set(getTagOfInstance(getNode(nodeOrRef)), label);
  }

  /**
   * Records `hasPointerCapture()` of the node on every delivery.
   */
  watchPointerCapture(nodeOrRef: NodeOrRef, label: string): void {
    const node = getNode(nodeOrRef);
    this.name(node, label);
    // $FlowFixMe[incompatible-type] Elements have the pointer capture methods.
    this.#captureProbes.push({label, node});
  }

  /**
   * Returns handler props that record every delivery to the component they
   * are spread on.
   *
   * @example
   * ```
   * <View {...recorder.props('button')} />
   * ```
   */
  props(
    label: string,
    options?: RecorderListenOptions,
  ): PointerEventRecorderProps {
    const props: {[key: string]: Handler} = {};
    for (const type of options?.types ?? POINTER_EVENT_NAMES) {
      this.#markListening(label, type);
      const propName = PROP_NAMES[type];
      props[propName] = this.#createHandler(
        label,
        type,
        'prop',
        false,
        options,
      );
      if (options?.capture === true) {
        props[propName + 'Capture'] = this.#createHandler(
          label,
          type,
          'prop',
          true,
          options,
        );
      }
    }
    // $FlowFixMe[incompatible-indexer] One handler for each requested prop.
    // $FlowFixMe[incompatible-type]
    return props;
  }

  /**
   * Records every delivery to listeners added with `addEventListener` on a
   * mounted node or on the document. Returns a function that removes them.
   */
  listen(
    nodeOrRef: NodeOrRef,
    label: string,
    options?: RecorderListenOptions,
  ): () => void {
    const node = getNode(nodeOrRef);
    this.name(node, label);
    // $FlowFixMe[incompatible-type] Nodes are event targets.
    const eventTarget: EventTarget = node;

    const removers: Array<() => void> = [];
    for (const type of options?.types ?? POINTER_EVENT_NAMES) {
      this.#markListening(label, type);
      for (const capture of options?.capture === true
        ? [false, true]
        : [false]) {
        const handler = this.#createHandler(
          label,
          type,
          'listener',
          capture,
          options,
        );
        // $FlowFixMe[incompatible-type] The event has the recorded shape.
        const listener: EventListener = handler;
        eventTarget.addEventListener(type, listener, capture);
        removers.push(() =>
          eventTarget.removeEventListener(type, listener, capture),
        );
      }
    }

    const remove = () => removers.forEach(remover => remover());
    this.#removeListeners.push(remove);
    return remove;
  }

  /**
   * Whether a listener of this recorder hears events of `type` on the node
   * with `label`.
   */
  isListening(label: string, type: PointerEventName): boolean {
    return this.#listening.get(label)?.has(type) ?? false;
  }

  /**
   * Returns the deliveries recorded since the last call.
   */
  take(): Array<PointerEventDelivery> {
    const deliveries = this.#deliveries.map(
      (delivery): PointerEventDelivery => ({
        ...delivery,
        target: this.#resolveLabel(delivery.target),
      }),
    );
    this.#deliveries = [];
    return deliveries;
  }

  /**
   * Returns the typed pointer events that native listeners saw since the
   * last call.
   */
  takeNative(): Array<NativePointerEventRecord> {
    const records: Array<NativePointerEventRecord> = [];
    const surfaceIds =
      this.#surfaceIds.length > 0 ? this.#surfaceIds : undefined;
    for (const entry of takeNativeEventLog(surfaceIds)) {
      const record = this.#toNativeRecord(entry);
      if (record != null) {
        records.push(record);
      }
    }
    return records;
  }

  /**
   * Removes the listeners added with `listen` and stops the native log.
   */
  dispose(): void {
    this.#removeListeners.forEach(remove => remove());
    this.#removeListeners = [];
    if (this.#recordsNative) {
      // What its surfaces still have in the log belongs to no one else.
      if (this.#surfaceIds.length > 0) {
        takeNativeEventLog(this.#surfaceIds);
      }
      stopNativeEventLog();
      this.#recordsNative = false;
    }
  }

  #markListening(label: string, type: PointerEventName): void {
    let types = this.#listening.get(label);
    if (types == null) {
      types = new Set();
      this.#listening.set(label, types);
    }
    types.add(type);
  }

  #resolveLabel(label: string): string {
    if (!label.startsWith('#')) {
      return label;
    }
    return this.#labels.get(Number(label.slice(1))) ?? label;
  }

  #toNativeRecord(entry: NativeEventLogEntry): ?NativePointerEventRecord {
    const type = NATIVE_EVENT_NAMES[entry.type];
    const pointerEvent = entry.pointerEvent;
    if (type == null || pointerEvent == null) {
      return null;
    }
    return {
      type,
      thread: entry.thread,
      target: this.#labels.get(entry.target) ?? `#${entry.target}`,
      timeStamp: entry.timeStamp ?? 0,
      fields: copyFields(pointerEvent),
    };
  }

  #createHandler(
    label: string,
    type: PointerEventName,
    via: 'prop' | 'listener',
    capture: boolean,
    options: ?RecorderListenOptions,
  ): Handler {
    return (event: RecordedEvent) => {
      const currentTargetTag = getTagOfInstance(event.currentTarget);
      if (currentTargetTag !== -1) {
        this.#labels.set(currentTargetTag, label);
      }
      const targetTag = getTagOfInstance(event.target);
      // The fields are on `nativeEvent` today. An event class that has them
      // on the event itself is read the same way.
      // $FlowFixMe[incompatible-type] An object read by key.
      const nativeEvent: {readonly [key: string]: unknown} =
        event.nativeEvent ?? event;
      const pointerId = Number(nativeEvent.pointerId);

      let eventId = this.#eventIds.get(nativeEvent);
      if (eventId == null) {
        eventId = this.#nextEventId++;
        this.#eventIds.set(nativeEvent, eventId);
      }

      const hasPointerCapture: {[key: string]: boolean} = {};
      for (const probe of this.#captureProbes) {
        hasPointerCapture[probe.label] =
          probe.node.hasPointerCapture(pointerId);
      }

      const delivery: PointerEventDelivery = {
        type,
        eventId,
        // The label when the node has one by now. Otherwise it is resolved
        // when the log is taken.
        target: this.#labels.get(targetTag) ?? `#${targetTag}`,
        currentTarget: label,
        phase:
          targetTag === currentTargetTag
            ? 'target'
            : capture
              ? 'capture'
              : 'bubble',
        via,
        timeStamp: event.timeStamp,
        fields: copyFields(nativeEvent),
        hasPointerCapture,
      };
      this.#deliveries.push(delivery);
      options?.onEvent?.(delivery, event);
    };
  }
}

export type {PointerEventRecorder};

/**
 * Creates a recorder for pointer events. See `PointerEventRecorder`.
 */
export function createPointerEventRecorder(): PointerEventRecorder {
  return new PointerEventRecorder();
}

export type PointerEventFormatOptions = {
  /**
   * Leaves these event types out of the lines.
   */
  without?: ReadonlyArray<PointerEventName>,
  /**
   * Prefixes each line with the pointer, as `p<index>` in the order the
   * pointers first appear, or with a given name.
   */
  pointers?: boolean | {readonly [pointerId: number]: string},
};

export type NativePointerEventFormatOptions = {
  ...PointerEventFormatOptions,
  /**
   * Leaves out the events at the document and at nodes that have no label.
   */
  labelledOnly?: boolean,
};

function pointerPrefix(
  pointerId: number,
  pointers: PointerEventFormatOptions['pointers'],
  seen: Array<number>,
): string {
  if (pointers == null || pointers === false) {
    return '';
  }
  if (pointers !== true) {
    return `${pointers[pointerId] ?? `#${pointerId}`} `;
  }
  let index = seen.indexOf(pointerId);
  if (index === -1) {
    index = seen.push(pointerId) - 1;
  }
  return `p${index} `;
}

/**
 * Formats deliveries as one `<type>@<target>` line per event, in the order
 * JavaScript received them. Several deliveries of one event count once.
 */
export function formatPointerEvents(
  deliveries: ReadonlyArray<PointerEventDelivery>,
  options?: PointerEventFormatOptions,
): Array<string> {
  const lines: Array<string> = [];
  const seen: Array<number> = [];
  let lastEventId = -1;
  for (const delivery of deliveries) {
    if (delivery.eventId === lastEventId) {
      continue;
    }
    lastEventId = delivery.eventId;
    if (options?.without?.includes(delivery.type) === true) {
      continue;
    }
    lines.push(
      pointerPrefix(delivery.fields.pointerId, options?.pointers, seen) +
        `${POINTER_EVENT_SHORT_NAMES[delivery.type]}@${delivery.target}`,
    );
  }
  return lines;
}

/**
 * Formats deliveries as one `<type>@<target> > <currentTarget> (<phase>)`
 * line per listener call.
 */
export function formatPointerEventDeliveries(
  deliveries: ReadonlyArray<PointerEventDelivery>,
): Array<string> {
  return deliveries.map(
    delivery =>
      `${POINTER_EVENT_SHORT_NAMES[delivery.type]}@${delivery.target} > ${delivery.currentTarget} (${delivery.phase})`,
  );
}

/**
 * Formats native records as one `<thread> <type>@<target>` line per event.
 * An event at a node with no label shows the node as `#<tag>`.
 */
export function formatNativePointerEvents(
  records: ReadonlyArray<NativePointerEventRecord>,
  options?: NativePointerEventFormatOptions,
): Array<string> {
  const lines: Array<string> = [];
  const seen: Array<number> = [];
  for (const record of records) {
    if (
      options?.labelledOnly === true &&
      (record.target === 'document' || record.target.startsWith('#'))
    ) {
      continue;
    }
    if (options?.without?.includes(record.type) === true) {
      continue;
    }
    lines.push(
      `${record.thread} ` +
        pointerPrefix(record.fields.pointerId, options?.pointers, seen) +
        `${POINTER_EVENT_SHORT_NAMES[record.type]}@${record.target}`,
    );
  }
  return lines;
}
