/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {HostInstance} from 'react-native';

import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {createRef} from 'react';
import {View} from 'react-native';

export type InputType = 'mouse' | 'touch' | 'pen';

export const INPUT_TYPES: ReadonlyArray<InputType> = ['mouse', 'touch', 'pen'];

type Ref = {current: HostInstance | null};

type Style = {readonly [key: string]: unknown};

export type NodeOptions = {
  style?: Style,
  children?: React.Node,
  /**
   * Event types the node listens to through props. All of them by default.
   * Pass an empty list for a node with no listener.
   */
  listen?: ReadonlyArray<Fantom.PointerEventName>,
  /**
   * Also listens in the capture phase.
   */
  capture?: boolean,
  onEvent?: (
    delivery: Fantom.PointerEventDelivery,
    event: Fantom.RecordedEvent,
  ) => void,
  /**
   * Lets the host flatten the node away. A node is kept by default, so that
   * the views match the labels.
   */
  collapsable?: boolean,
  /**
   * Which native panning the node leaves to its scrolling ancestors.
   */
  touchAction?: Fantom.TouchAction,
  props?: {readonly [key: string]: unknown},
};

/**
 * Everything one test needs: a recorder, the roots it rendered, the devices
 * it created, and the labels of the nodes in its tree.
 */
export class PointerEventTestBed {
  readonly recorder: Fantom.PointerEventRecorder =
    Fantom.createPointerEventRecorder();
  #roots: Array<Fantom.Root> = [];
  #refs: Map<string, Ref> = new Map();
  #rootsWithHeldMounts: Set<Fantom.Root> = new Set();
  #disposed: boolean = false;

  constructor() {
    this.recorder.startNativeLog();
  }

  /**
   * The ref of the node with this label.
   */
  ref(label: string): Ref {
    let ref = this.#refs.get(label);
    if (ref == null) {
      ref = createRef<HostInstance>();
      this.#refs.set(label, ref);
    }
    return ref;
  }

  /**
   * The mounted node with this label.
   */
  element(label: string): HostInstance {
    const node = this.#refs.get(label)?.current;
    if (node == null) {
      throw new Error(`No mounted node is labelled '${label}'`);
    }
    return node;
  }

  /**
   * A view that records the pointer events it hears under `label`.
   */
  node(label: string, options?: NodeOptions): React.MixedElement {
    const style: {[key: string]: unknown} = {...options?.style};
    if (options?.touchAction != null) {
      style.touchAction = options.touchAction;
    }
    const listeners = this.recorder.props(label, {
      types: options?.listen,
      capture: options?.capture,
      onEvent: options?.onEvent,
    });
    const props: {[key: string]: unknown} = {...options?.props};
    return (
      // $FlowFixMe[cannot-spread-indexer] Listener props and the props of the feature.
      <View
        key={label}
        ref={this.ref(label)}
        collapsable={options?.collapsable ?? false}
        // $FlowFixMe[incompatible-type] The style may hold `touchAction`.
        style={style}
        {...listeners}
        {...props}>
        {options?.children}
      </View>
    );
  }

  /**
   * Renders the tree in a new root and labels its nodes in both logs.
   */
  render(
    element: React.MixedElement,
    size?: {width: number, height: number},
  ): Fantom.Root {
    const root = Fantom.createRoot({
      viewportWidth: size?.width ?? 400,
      viewportHeight: size?.height ?? 400,
    });
    this.#roots.push(root);
    this.recorder.observeRoot(root);
    this.update(root, element);
    this.recorder.name(root.document, 'document');
    return root;
  }

  /**
   * Keeps the UI thread on the tree that is mounted now. What JavaScript
   * commits from here on is not mounted until `releaseMounts(root)`: pointer
   * input is hit-tested against the tree the UI thread still has.
   *
   * A render that a listener asks for is committed when the `runJS()` it ran
   * in returns, never while the listener runs. A row about a node that
   * JavaScript removed therefore holds the mounts, lets JavaScript run, and
   * only then sends the samples that meet the removed node.
   */
  holdMounts(root: Fantom.Root): void {
    Fantom.pauseMounting(root);
    this.#rootsWithHeldMounts.add(root);
  }

  /**
   * Mounts what was committed since `holdMounts(root)`.
   */
  releaseMounts(root: Fantom.Root): void {
    if (this.#rootsWithHeldMounts.delete(root)) {
      Fantom.resumeMounting(root);
    }
  }

  /**
   * Renders another tree in the root, from outside of any listener.
   */
  update(root: Fantom.Root, element: React.MixedElement): void {
    Fantom.runTask(() => {
      root.render(element);
    });
    this.nameNodes();
  }

  nameNodes(): void {
    for (const [label, ref] of this.#refs) {
      if (ref.current != null) {
        this.recorder.name(ref.current, label);
      }
    }
  }

  /**
   * The labels from the node with `label` up to the root, for the nodes that
   * are mounted.
   */
  labelPath(label: string): Array<string> {
    const labels: Map<interface {}, string> = new Map();
    for (const [name, ref] of this.#refs) {
      if (ref.current != null) {
        labels.set(ref.current, name);
      }
    }
    const path: Array<string> = [];
    let node: ?interface {} = this.#refs.get(label)?.current;
    if (node == null) {
      return [label];
    }
    while (node != null) {
      const name = labels.get(node);
      if (name != null) {
        path.push(name);
      }
      // $FlowExpectedError[prop-missing] Public instances are DOM nodes.
      node = node.parentNode;
    }
    return path;
  }

  /**
   * Whether a listener of the recorder hears an event of `type` at the node
   * with `label`: on the node itself, or, for an event that bubbles, on one
   * of its ancestors.
   */
  hears(type: Fantom.PointerEventName, label: string): boolean {
    const labels =
      type === 'pointerenter' || type === 'pointerleave'
        ? [label]
        : this.labelPath(label);
    return labels.some(name => this.recorder.isListening(name, type));
  }

  /**
   * A device of the input type. `hover`, `down`, `moveTo`, `up` and `leave`
   * are the steps every input type has: a mouse and a pen hover on the way
   * to a point, a touch does not.
   */
  pointer(
    input: InputType,
    root: Fantom.Root,
    options?: Partial<Fantom.PointerOptions>,
  ): Fantom.Pointer {
    return Fantom.createPointer(input, this.pointerOptions(root, options));
  }

  /**
   * The options of a device that a test creates itself with
   * `Fantom.createPointer`.
   */
  pointerOptions(
    root: Fantom.Root,
    options?: Partial<Fantom.PointerOptions>,
  ): Fantom.PointerOptions {
    return {...options, root};
  }

  /**
   * Lets JavaScript run: it handles every event that is queued for it.
   */
  runJS(): void {
    Fantom.runWorkLoop();
    this.nameNodes();
  }

  /**
   * The events JavaScript listeners received since the last call, one
   * `<type>@<target>` line per event.
   */
  jsEvents(options?: Fantom.PointerEventFormatOptions): Array<string> {
    return Fantom.formatPointerEvents(this.recorder.take(), options);
  }

  /**
   * The typed pointer events native listeners saw since the last call, one
   * `<thread> <type>@<target>` line per event. Events at the root are left
   * out.
   */
  nativeEvents(options?: Fantom.PointerEventFormatOptions): Array<string> {
    return Fantom.formatNativePointerEvents(this.recorder.takeNative(), {
      ...options,
      labelledOnly: true,
    });
  }

  /**
   * Destroys the root in the middle of a test, with whatever its pointers
   * still hold.
   */
  destroy(root: Fantom.Root): void {
    this.releaseMounts(root);
    this.#roots = this.#roots.filter(other => other !== root);
    root.destroy();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    try {
      for (const root of Array.from(this.#rootsWithHeldMounts)) {
        this.releaseMounts(root);
      }
      Fantom.resetPointerInput();
      Fantom.runWorkLoop();
    } finally {
      this.recorder.dispose();
      this.#roots.forEach(root => root.destroy());
      // Unmounting may leave work behind, such as the teardown of a native
      // animation.
      Fantom.runWorkLoop();
    }
  }
}

/**
 * One `<type>@<target>:<label>` line per event, where `<label>` is the
 * watched node that `hasPointerCapture()` named while the first listener
 * ran, or `-` when none had the capture.
 */
export function formatPointerCapture(
  deliveries: ReadonlyArray<Fantom.PointerEventDelivery>,
): Array<string> {
  const lines: Array<string> = [];
  let lastEventId = -1;
  for (const delivery of deliveries) {
    if (delivery.eventId === lastEventId) {
      continue;
    }
    lastEventId = delivery.eventId;
    const holders = Object.keys(delivery.hasPointerCapture).filter(
      label => delivery.hasPointerCapture[label],
    );
    lines.push(
      `${Fantom.POINTER_EVENT_SHORT_NAMES[delivery.type]}@${delivery.target}:${holders.join('+') || '-'}`,
    );
  }
  return lines;
}

/**
 * Prefixes each line with the thread a native listener ran on.
 */
export function onThread(
  thread: 'ui' | 'js',
  lines: ReadonlyArray<string>,
): Array<string> {
  return lines.map(line => `${thread} ${line}`);
}

/**
 * `true` when the row applies to the input type, or the reason it does not.
 */
export type Applicability = true | string;

export type ScenarioRow = Readonly<{
  /**
   * The behavior the row states.
   */
  title: string,
  /**
   * Where the behavior is specified.
   */
  reference: string,
  inputs: Readonly<{
    mouse: Applicability,
    touch: Applicability,
    pen: Applicability,
  }>,
  run: (input: InputType, bed: PointerEventTestBed) => void,
}>;

/**
 * Defines one test for each input type the row applies to. An input type the
 * row does not apply to carries its reason in the row and gets no test.
 *
 * Throws when the row does not name its reference, leaves an input type out
 * with no reason, or applies to none.
 */
export function scenario(row: ScenarioRow): void {
  if (row.reference.length === 0) {
    throw new Error(`The row '${row.title}' names no reference`);
  }
  for (const input of INPUT_TYPES) {
    const applicability = row.inputs[input];
    if (applicability !== true && !(applicability.length > 0)) {
      throw new Error(
        `The row '${row.title}' does not say why it leaves out the ${input}`,
      );
    }
  }
  if (INPUT_TYPES.every(input => row.inputs[input] !== true)) {
    throw new Error(`The row '${row.title}' applies to no input type`);
  }
  describe(row.title, () => {
    for (const input of INPUT_TYPES) {
      if (row.inputs[input] !== true) {
        continue;
      }
      it(`with a ${input}`, () => {
        const bed = new PointerEventTestBed();
        try {
          row.run(input, bed);
        } finally {
          bed.dispose();
        }
      });
    }
  });
}
