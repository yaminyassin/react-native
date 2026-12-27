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
import type {NodeLike, NodeOrRef} from './FantomInternals';
import type {Root} from './index';
import type {PointerSample} from './PlatformTouchEvents';
import type {HostInstance} from 'react-native';

import NativeFantom from '../../../packages/react-native/src/private/testing/fantom/specs/NativeFantom';
import {getAnglesFromTilt} from '../../../packages/react-native/src/private/webapis/pointerevents/internals/PenOrientation';
import {getNode, rootCleanups, runOnUIThread} from './FantomInternals';
import {
  discardPlatformTouchEvents,
  enqueuePlatformTouchEvent,
  resetPlatformTouchEvents,
} from './PlatformTouchEvents';
import {getNodeFromPublicInstance} from 'react-native/react-private-interface';

export type PointerType = 'mouse' | 'touch' | 'pen';

/**
 * A value of `touchAction`: `auto`, `none`, `manipulation`, or a list such as
 * `pan-x pan-down`.
 */
export type TouchAction = string;

/**
 * Values a test can give with a sample. Anything left out comes from the
 * state of the virtual device.
 *
 * `width`, `height`, `pressure`, `tangentialPressure`, `tiltX`, `tiltY` and
 * `twist` are what the device reports: a value given here stays on the device
 * for the samples after this one. A device that is not given a `pressure`
 * does not measure it. A press begins without one, and its release repeats the
 * last one, as real hardware does. `cancel` does not take these values.
 *
 * `pointerId`, `screenX`, `screenY` and `timeStamp` are for this one sample. A
 * touch reads `pointerId` only when it goes down, and keeps it until it lifts.
 */
export type PointerFieldOverrides = {
  pointerId?: number,
  width?: number,
  height?: number,
  pressure?: number,
  tangentialPressure?: number,
  tiltX?: number,
  tiltY?: number,
  twist?: number,
  screenX?: number,
  screenY?: number,
  timeStamp?: number,
};

export type PointerPoint = Readonly<{x: number, y: number}>;

export type PointerSampleOptions = {
  /**
   * Sends the sample to this node, with the hit path of its ancestors, in
   * place of the node under the pointer. Only for a target that a hit test
   * cannot produce. The path holds every ancestor JavaScript has, also one
   * that was flattened away, which a platform would not report.
   */
  target?: NodeOrRef,
  /**
   * Sends the sample with this hit path, ordered from the target to the
   * root, in place of the result of the hit test. Use it to play back the
   * path a platform reported.
   */
  hitPath?: ReadonlyArray<NodeOrRef>,
  /**
   * Where the device was between the sample before and this one, the oldest
   * point first. A digitizer measures more often than the platform tells.
   */
  pointsBefore?: ReadonlyArray<PointerPoint>,
  /**
   * Where the platform expects the pointer next.
   */
  predictedPoints?: ReadonlyArray<PointerPoint>,
  ...PointerFieldOverrides,
};

export type PointerSampleKind = 'down' | 'move' | 'up' | 'cancel' | 'leave';

export type PointerSampleResult = Readonly<{
  sample: PointerSampleKind,
  /**
   * The time stamp of the sample. Every event derived from the sample
   * carries it.
   */
  timeStamp: number,
  /**
   * Native tags from the target to the root. Empty when the pointer is
   * outside the surface.
   */
  hitPath: ReadonlyArray<number>,
  /**
   * `grabbed` once a native scroll view has taken the gesture over,
   * `disallowed` when the touch action kept it from doing so.
   */
  nativeScroll: 'none' | 'grabbed' | 'disallowed',
}>;

/**
 * A scroll view that scrolls natively under a touch, as it does on a device.
 */
export type NativeScrollView = Readonly<{
  node: NodeOrRef,
  axis: 'x' | 'y',
}>;

export type PointerOptions = {
  root: Root,
  /**
   * Also sends the touch events that the platforms send for a contact, beside
   * the pointer input. The responder system, and with it `Pressable`, listens
   * to them.
   */
  emitTouchEvents?: boolean,
  /**
   * Whether the pointer acts on what is under it directly. A touch does. A pen
   * does when it draws on the screen, and does not, which is the default here,
   * when it moves a cursor from beside the screen.
   */
  isDirect?: boolean,
  /**
   * Whether the pointer can be over something that it does not touch. A mouse
   * and a pen can. A touch cannot, unless a headset tracks the finger.
   */
  canHover?: boolean,
  /**
   * Added to the identifier a platform would give the pointer. Two mice or two
   * pens in one test would have the same one.
   */
  pointerIdOffset?: number,
  /**
   * Touch only. A touch that drags further than the touch slop along the
   * axis of one of these scroll views is taken over by it: the pointer is
   * cancelled and the drag scrolls, unless the touch action in effect keeps
   * that axis for the application.
   *
   * This is the virtual device playing the platform's scroll view, which
   * Fantom does not have. It shows that the backend knows which views may
   * scroll and handles the cancel the platform then sends. It does not show
   * that a platform scroll view obeys the touch action: that needs a device.
   */
  nativeScrollViews?: ReadonlyArray<NativeScrollView>,
};

export type ModifierKeys = {
  ctrlKey?: boolean,
  shiftKey?: boolean,
  altKey?: boolean,
  metaKey?: boolean,
};

export const MouseButton = {
  Primary: 0,
  Auxiliary: 1,
  Secondary: 2,
  Back: 3,
  Forward: 4,
} as const;

export type MouseButtonValue = 0 | 1 | 2 | 3 | 4;

const BUTTONS_BIT_FOR_BUTTON: ReadonlyArray<number> = [1, 4, 2, 8, 16, 32];

const PEN_BARREL_BUTTON = 2;
const PEN_ERASER_BUTTON = 5;

// The identifiers the iOS adapter assigns.
const MOUSE_POINTER_ID = 0;
const PEN_POINTER_ID = 1;
const TOUCH_POINTER_ID_OFFSET = 2;

// Distance in points a touch travels before a native scroll view takes it.
const NATIVE_SCROLL_TOUCH_SLOP = 8;

// The surface of every contact that is down, by its identifier.
const activeTouches: Map<number, RootTag> = new Map();

type LivePointer = {
  surfaceId: RootTag,
  // Ends whatever the pointer still holds.
  end: () => void,
};

// Pointers that may still hold a press or a hover.
const livePointers: Set<LivePointer> = new Set();

let lastTimeStamp = 0;

function nextTimeStamp(): number {
  lastTimeStamp = Math.max(performance.now(), lastTimeStamp + 1);
  return lastTimeStamp;
}

/**
 * Returns the native tag of a mounted node.
 */
export function getNativeTag(nodeOrRef: NodeOrRef): number {
  const node = getNode(nodeOrRef);
  // $FlowExpectedError[prop-missing] Public instances keep their native tag.
  const tag: unknown = node.__nativeTag;
  if (typeof tag !== 'number') {
    throw new TypeError('Could not get the native tag of the node');
  }
  return tag;
}

function getHitPathOfNode(
  nodeOrRef: NodeOrRef,
  rootTag: number,
): Array<number> {
  const path: Array<number> = [];
  let node: ?NodeLike = getNode(nodeOrRef);
  while (node != null) {
    // $FlowExpectedError[prop-missing] Public instances keep their native tag.
    const tag: unknown = node.__nativeTag;
    if (typeof tag === 'number') {
      path.push(tag);
    }
    // $FlowExpectedError[prop-missing] Public instances are DOM nodes.
    node = node.parentNode;
  }
  if (path[path.length - 1] !== rootTag) {
    path.push(rootTag);
  }
  return path;
}

function getScrollOffset(view: NativeScrollView): number {
  const node = getNode(view.node);
  // $FlowExpectedError[prop-missing] Elements report their scroll position.
  const offset: unknown = view.axis === 'x' ? node.scrollLeft : node.scrollTop;
  return typeof offset === 'number' ? offset : 0;
}

type DeviceFields = {
  width: number,
  height: number,
  // Null while the device does not measure it.
  pressure: number | null,
  tangentialPressure: number,
  tiltX: number,
  tiltY: number,
  twist: number,
};

/**
 * A virtual input device: a mouse, one finger, or a stylus.
 *
 * A mouse is one hovering pointer with five buttons and modifier keys.
 *
 * A touch is one finger. It does not hover: its first sample is the one that
 * puts it down. Several touch pointers on a root are a multi-touch gesture.
 *
 * A pen hovers while it is in range, reports pressure, tilt and twist, and
 * has a barrel button and an eraser.
 *
 * `hover`, `down`, `moveTo`, `up`, `cancel` and `leave` exist for every type,
 * so that one test can run with each of them.
 */
class Pointer {
  readonly pointerType: PointerType;

  #surfaceId: RootTag;
  #emitTouchEvents: boolean;
  #isDirect: boolean;
  #canHover: boolean;
  #pointerId: number;
  #x: number = 0;
  #y: number = 0;
  // The buttons that are down.
  #pressedButtons: Set<number> = new Set();
  #modifierKeys: ModifierKeys = {};
  #fields: DeviceFields = {
    width: 1,
    height: 1,
    pressure: null,
    tangentialPressure: 0,
    tiltX: 0,
    tiltY: 0,
    twist: 0,
  };
  // Target-first tags of the last sample, while the pointer is over the
  // surface.
  #lastHitPath: ReadonlyArray<number> = [];

  // A touch: the identifier of the first contact, and the scroll view that
  // may take the drag.
  #firstPointerId: number;
  #nativeScrollViews: ReadonlyArray<NativeScrollView>;
  #scroll: ?{
    view: NativeScrollView,
    startX: number,
    startY: number,
    // Where the scroll view was when the touch went down.
    startOffset: number,
    grabbed: boolean,
  } = null;

  // A pen: which end the next contact uses, and the button of the one that
  // is in contact.
  #eraser: boolean = false;
  #tipButton: number = 0;

  constructor(pointerType: PointerType, options: PointerOptions) {
    this.pointerType = pointerType;
    const firstPointerId =
      pointerType === 'mouse'
        ? MOUSE_POINTER_ID
        : pointerType === 'pen'
          ? PEN_POINTER_ID
          : TOUCH_POINTER_ID_OFFSET;
    this.#firstPointerId = firstPointerId + (options.pointerIdOffset ?? 0);
    this.#pointerId = this.#firstPointerId;
    this.#surfaceId = options.root.getRootTag();
    this.#emitTouchEvents = options.emitTouchEvents ?? false;
    this.#isDirect = options.isDirect ?? pointerType === 'touch';
    this.#canHover = options.canHover ?? pointerType !== 'touch';
    this.#nativeScrollViews = options.nativeScrollViews ?? [];
    livePointers.add({surfaceId: this.#surfaceId, end: () => this.#end()});
  }

  /**
   * The identifier of the pointer. A touch gets it when it goes down.
   */
  // $FlowExpectedError[unsafe-getters-setters]
  get pointerId(): number {
    return this.#pointerId;
  }

  /**
   * The `buttons` bitmask: the sum of the bits of the buttons that are down.
   * 1 while a touch is down.
   */
  // $FlowExpectedError[unsafe-getters-setters]
  get buttons(): number {
    let buttons = 0;
    for (const button of this.#pressedButtons) {
      buttons += BUTTONS_BIT_FOR_BUTTON[button];
    }
    return buttons;
  }

  /**
   * Moves the pointer. A mouse with no button held, and a pen that is not in
   * contact, hover. A touch has to be down.
   */
  moveTo(
    x: number,
    y: number,
    options?: PointerSampleOptions,
  ): PointerSampleResult {
    return this.pointerType === 'touch'
      ? this.#moveTouch(x, y, options)
      : this.#move(x, y, options);
  }

  /**
   * Moves a pointer that touches nothing to the point. Does nothing for one
   * that cannot hover, which stays where it was.
   */
  hover(
    x: number,
    y: number,
    options?: PointerSampleOptions,
  ): ?PointerSampleResult {
    return this.#canHover ? this.#move(x, y, options) : null;
  }

  /**
   * Presses at the point: the primary button of a mouse, the tip of a pen
   * (the eraser once `setEraser(true)` was called), or the finger. A mouse
   * and a pen move to the point first, in a sample of its own that does not
   * get the options. Returns the sample of the press.
   */
  down(
    x: number,
    y: number,
    options?: PointerSampleOptions,
  ): PointerSampleResult {
    if (this.pointerType === 'touch') {
      return this.#putTouchDown(x, y, options);
    }
    this.#move(x, y, null);
    return this.downHere(options);
  }

  /**
   * Presses where the pointer already is, with no move before it. A touch
   * goes down where it last was.
   */
  downHere(options?: PointerSampleOptions): PointerSampleResult {
    switch (this.pointerType) {
      case 'touch':
        return this.#putTouchDown(this.#x, this.#y, options);
      case 'pen':
        this.#tipButton = this.#eraser ? PEN_ERASER_BUTTON : 0;
        this.#fields.pressure = null;
        return this.#setButton(this.#tipButton, true, options);
      default:
        return this.press(MouseButton.Primary, options);
    }
  }

  /**
   * Mouse only. Presses one button where the cursor is. The first button
   * starts a press; a further one is a chord.
   */
  press(
    button: MouseButtonValue = MouseButton.Primary,
    options?: PointerSampleOptions,
  ): PointerSampleResult {
    this.#expectType('press', 'mouse');
    this.#fields.pressure = null;
    return this.#setButton(button, true, options);
  }

  /**
   * Mouse only. Releases one button. Releasing the last one ends the press.
   */
  release(
    button: MouseButtonValue = MouseButton.Primary,
    options?: PointerSampleOptions,
  ): PointerSampleResult {
    this.#expectType('release', 'mouse');
    return this.#setButton(button, false, options);
  }

  /**
   * Releases the primary button of a mouse, lifts the tip of a pen, which
   * stays in range and hovers, or lifts the finger.
   */
  up(options?: PointerSampleOptions): PointerSampleResult {
    switch (this.pointerType) {
      case 'touch':
        return this.#liftTouch(options);
      case 'pen':
        return this.#setButton(this.#tipButton, false, options);
      default:
        return this.release(MouseButton.Primary, options);
    }
  }

  /**
   * Ends the input as the operating system does when it takes the gesture over,
   * when a hovering pen leaves the range in which the digitizer detects it, or
   * when a mouse is disconnected.
   */
  cancel(options?: PointerSampleOptions): PointerSampleResult {
    if (this.pointerType === 'touch') {
      this.#scroll = null;
      this.#endContact();
    }
    return this.#cancel(options);
  }

  /**
   * Moves a pointer that hovers off the surface. Does nothing for one that
   * cannot.
   */
  leave(): ?PointerSampleResult {
    return this.#canHover ? this.#leave() : null;
  }

  /**
   * Pen only.
   */
  pressBarrelButton(options?: PointerSampleOptions): PointerSampleResult {
    this.#expectType('pressBarrelButton', 'pen');
    return this.#setButton(PEN_BARREL_BUTTON, true, options);
  }

  /**
   * Pen only.
   */
  releaseBarrelButton(options?: PointerSampleOptions): PointerSampleResult {
    this.#expectType('releaseBarrelButton', 'pen');
    return this.#setButton(PEN_BARREL_BUTTON, false, options);
  }

  /**
   * Pen only. Chooses which end of the pen the next contact uses.
   */
  setEraser(eraser: boolean): void {
    this.#expectType('setEraser', 'pen');
    if (this.buttons !== 0) {
      throw new Error('The pen cannot be turned over while it is in contact');
    }
    this.#eraser = eraser;
  }

  /**
   * Mouse and pen only.
   */
  setModifierKeys(modifierKeys: ModifierKeys): void {
    this.#expectType('setModifierKeys', 'mouse', 'pen');
    this.#modifierKeys = {...modifierKeys};
  }

  #expectType(method: string, ...types: ReadonlyArray<PointerType>): void {
    if (!types.includes(this.pointerType)) {
      throw new Error(`A ${this.pointerType} pointer has no ${method}()`);
    }
  }

  #applyOptions(options: ?PointerSampleOptions): void {
    if (options == null) {
      return;
    }
    const fields = this.#fields;
    fields.width = options.width ?? fields.width;
    fields.height = options.height ?? fields.height;
    fields.pressure = options.pressure ?? fields.pressure;
    fields.tangentialPressure =
      options.tangentialPressure ?? fields.tangentialPressure;
    fields.tiltX = options.tiltX ?? fields.tiltX;
    fields.tiltY = options.tiltY ?? fields.tiltY;
    fields.twist = options.twist ?? fields.twist;
  }

  #resolveHitPath(
    kind: PointerSampleKind,
    options: ?PointerSampleOptions,
  ): Array<number> {
    if (kind === 'leave') {
      return [];
    }
    if (options?.hitPath != null) {
      return options.hitPath.map(getNativeTag);
    }
    if (options?.target != null) {
      return getHitPathOfNode(options.target, Number(this.#surfaceId));
    }
    const hitPath = NativeFantom.findHitPathAtPoint(
      this.#surfaceId,
      this.#x,
      this.#y,
    );
    // A pressed pointer always has a target: outside of every view it is the
    // root, as on iOS.
    if (hitPath.length === 0 && (this.buttons !== 0 || kind !== 'move')) {
      return [Number(this.#surfaceId)];
    }
    return hitPath;
  }

  #createEventInit(options: ?PointerSampleOptions): {[key: string]: unknown} {
    const init: {[key: string]: unknown} = {
      pointerId:
        this.pointerType === 'touch'
          ? this.#pointerId
          : (options?.pointerId ?? this.#pointerId),
      pointerType: this.pointerType,
      isDirect: this.#isDirect,
      canHover: this.#canHover,
      clientX: this.#x,
      clientY: this.#y,
      screenX: options?.screenX ?? this.#x,
      screenY: options?.screenY ?? this.#y,
      buttons: this.buttons,
      ...this.#fields,
      ...getAnglesFromTilt(this.#fields.tiltX, this.#fields.tiltY),
      ctrlKey: this.#modifierKeys.ctrlKey ?? false,
      shiftKey: this.#modifierKeys.shiftKey ?? false,
      altKey: this.#modifierKeys.altKey ?? false,
      metaKey: this.#modifierKeys.metaKey ?? false,
      timeStamp: options?.timeStamp ?? nextTimeStamp(),
    };
    const atPoint = ({x, y}: PointerPoint) => ({
      ...init,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
    });
    const {pointsBefore, predictedPoints} = options ?? {};
    return {
      ...init,
      coalescedEvents: pointsBefore && [...pointsBefore.map(atPoint), init],
      predictedEvents: predictedPoints?.map(atPoint),
    };
  }

  /**
   * Hands one sample of the device to the shared pointer events backend on the
   * UI thread. JavaScript does not run until the test runs the work loop.
   */
  #submit(
    kind: PointerSampleKind,
    options: ?PointerSampleOptions,
  ): PointerSampleResult {
    const hitPath = this.#resolveHitPath(kind, options);
    const sample: PointerSample = {
      surfaceId: this.#surfaceId,
      kind,
      hitPath,
      init: this.#createEventInit(options),
    };

    runOnUIThread(() => {
      // The platform sends the touch event of a contact itself.
      if (this.#emitTouchEvents) {
        enqueuePlatformTouchEvent(sample);
      }
      NativeFantom.submitPointerSample(
        sample.surfaceId,
        hitPath[0],
        kind === 'cancel',
        sample.init,
      );
    });

    const stillOverSurface =
      kind === 'leave' ||
      kind === 'cancel' ||
      (kind === 'up' && !this.#canHover)
        ? false
        : hitPath.length > 0;
    this.#lastHitPath = stillOverSurface ? hitPath : [];

    return {
      sample: kind,
      timeStamp: Number(sample.init.timeStamp),
      hitPath,
      nativeScroll: 'none',
    };
  }

  #setButton(
    button: number,
    pressed: boolean,
    options: ?PointerSampleOptions,
  ): PointerSampleResult {
    if (BUTTONS_BIT_FOR_BUTTON[button] == null) {
      throw new RangeError(`Unknown pointer button ${button}`);
    }
    if (pressed === this.#pressedButtons.has(button)) {
      throw new Error(
        `Button ${button} is already ${pressed ? 'pressed' : 'released'}`,
      );
    }

    const previousButtons = this.buttons;
    if (pressed) {
      this.#pressedButtons.add(button);
    } else {
      this.#pressedButtons.delete(button);
    }
    this.#applyOptions(options);

    if (previousButtons === 0) {
      return this.#submit('down', options);
    }
    if (this.buttons === 0) {
      return this.#submit('up', options);
    }
    // A button that changes while another one is held is a move.
    return this.#submit('move', options);
  }

  #move(
    x: number,
    y: number,
    options: ?PointerSampleOptions,
  ): PointerSampleResult {
    this.#x = x;
    this.#y = y;
    this.#applyOptions(options);
    return this.#submit('move', options);
  }

  #cancel(options: ?PointerSampleOptions): PointerSampleResult {
    if (this.pointerType === 'touch' && this.buttons === 0) {
      throw new Error('A touch that is not pressed cannot be cancelled');
    }
    this.#pressedButtons.clear();
    return this.#submit('cancel', options);
  }

  #leave(): PointerSampleResult {
    if (this.buttons !== 0) {
      throw new Error('A pressed pointer cannot leave the surface');
    }
    return this.#submit('leave', null);
  }

  /**
   * Ends whatever the pointer still holds: a press is cancelled and a hover
   * leaves the surface.
   */
  #end(): void {
    if (this.pointerType === 'touch') {
      this.#scroll = null;
      this.#endContact();
    }
    if (this.buttons !== 0) {
      this.#cancel(null);
    } else if (this.#lastHitPath.length > 0) {
      this.#leave();
    }
  }

  #putTouchDown(
    x: number,
    y: number,
    options: ?PointerSampleOptions,
  ): PointerSampleResult {
    if (this.buttons !== 0) {
      throw new Error('The touch is already down');
    }

    // A contact gets the lowest identifier that is free, and keeps it until it
    // lifts.
    let pointerId = options?.pointerId ?? this.#firstPointerId;
    while (options?.pointerId == null && activeTouches.has(pointerId)) {
      pointerId++;
    }
    activeTouches.set(pointerId, this.#surfaceId);
    this.#pointerId = pointerId;

    this.#x = x;
    this.#y = y;
    this.#fields.pressure = null;
    const result = this.#setButton(0, true, options);

    const scrollView = this.#findScrollView(result.hitPath);
    this.#scroll =
      scrollView == null
        ? null
        : {
            view: scrollView,
            startX: x,
            startY: y,
            startOffset: getScrollOffset(scrollView),
            grabbed: false,
          };
    return result;
  }

  #moveTouch(
    x: number,
    y: number,
    options: ?PointerSampleOptions,
  ): PointerSampleResult {
    const scroll = this.#scroll;
    if (this.buttons === 0 && scroll?.grabbed !== true) {
      throw new Error('A touch that is not down cannot move');
    }
    if (scroll == null) {
      return this.#move(x, y, options);
    }

    const distanceX = x - scroll.startX;
    const distanceY = y - scroll.startY;
    const distance = scroll.view.axis === 'x' ? distanceX : distanceY;

    if (scroll.grabbed) {
      this.#x = x;
      this.#y = y;
      this.#scrollTo(scroll.view, scroll.startOffset - distance);
      return {
        sample: 'move',
        timeStamp: nextTimeStamp(),
        hitPath: [],
        nativeScroll: 'grabbed',
      };
    }

    if (Math.abs(distance) <= NATIVE_SCROLL_TOUCH_SLOP) {
      return this.#move(x, y, options);
    }

    const mayScroll = NativeFantom.canPanWithPointer(
      this.#pointerId,
      getNativeTag(scroll.view.node),
      distanceX,
      distanceY,
    );
    if (!mayScroll) {
      // The application keeps the gesture for the rest of the touch.
      this.#scroll = null;
      return {...this.#move(x, y, options), nativeScroll: 'disallowed'};
    }

    // The scroll view takes the gesture: the platform cancels the pointer in
    // place of delivering this move.
    scroll.grabbed = true;
    this.#x = x;
    this.#y = y;
    this.#endContact();
    const result = this.#cancel(options);
    this.#scrollTo(scroll.view, scroll.startOffset - distance);
    return {...result, nativeScroll: 'grabbed'};
  }

  #liftTouch(options: ?PointerSampleOptions): PointerSampleResult {
    if (this.#scroll?.grabbed === true) {
      this.#scroll = null;
      return {
        sample: 'up',
        timeStamp: nextTimeStamp(),
        hitPath: [],
        nativeScroll: 'grabbed',
      };
    }
    this.#scroll = null;
    this.#endContact();
    return this.#setButton(0, false, options);
  }

  /**
   * The innermost scroll view in a hit path.
   */
  #findScrollView(hitPath: ReadonlyArray<number>): ?NativeScrollView {
    for (const tag of hitPath) {
      const scrollView = this.#nativeScrollViews.find(
        view => getNativeTag(view.node) === tag,
      );
      if (scrollView != null) {
        return scrollView;
      }
    }
    return null;
  }

  #endContact(): void {
    activeTouches.delete(this.#pointerId);
  }

  #scrollTo(view: NativeScrollView, offset: number): void {
    const node = getNode(view.node);
    // $FlowFixMe[incompatible-type] Public instances are backed by HostInstance.
    const hostInstance: HostInstance = node;
    const position = Math.max(0, offset);
    runOnUIThread(() => {
      NativeFantom.enqueueScrollEvent(
        getNodeFromPublicInstance(hostInstance),
        view.axis === 'x' ? {x: position, y: 0} : {x: 0, y: position},
      );
    });
  }
}

export type {Pointer};

/**
 * Creates a virtual input device that sends pointer input to a root the way a
 * platform does: by position, with the fields the device reports. Samples are
 * submitted on the UI thread; JavaScript sees them once the work loop runs.
 *
 * @example
 * ```
 * const mouse = Fantom.createPointer('mouse', {root});
 * mouse.moveTo(10, 10);
 * mouse.press();
 *
 * // Native listeners have observed the press. JavaScript has not.
 *
 * Fantom.runWorkLoop();
 * ```
 */
export function createPointer(
  type: PointerType,
  options: PointerOptions,
): Pointer {
  return new Pointer(type, options);
}

/**
 * Ends every press and hover that a virtual pointer still holds, so that the
 * next test starts with no pointer on any surface. Call it before the roots
 * are destroyed, then run the work loop.
 */
export function resetPointerInput(): void {
  for (const pointer of livePointers) {
    pointer.end();
  }
  livePointers.clear();
  activeTouches.clear();
  resetPlatformTouchEvents();
}

/**
 * Forgets the virtual pointers of a surface without sending anything for
 * them, as a platform does when the surface they were on goes away.
 */
function discardPointerInput(surfaceId: RootTag): void {
  for (const pointer of Array.from(livePointers)) {
    if (pointer.surfaceId === surfaceId) {
      livePointers.delete(pointer);
    }
  }
  for (const [pointerId, touchedSurfaceId] of Array.from(activeTouches)) {
    if (touchedSurfaceId === surfaceId) {
      activeTouches.delete(pointerId);
    }
  }
  discardPlatformTouchEvents(Number(surfaceId));
}

rootCleanups.add(discardPointerInput);

/**
 * Returns the native tags of the views under a point of the root, from the
 * hit view to the root, in the tree that is mounted. A node that was
 * flattened away has no view and is not in the path. Empty when the point is
 * outside of every view.
 */
export function findHitPathAtPoint(
  root: Root,
  x: number,
  y: number,
): Array<number> {
  return NativeFantom.findHitPathAtPoint(root.getRootTag(), x, y);
}
