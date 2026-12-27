/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 * @format
 */

export type PointerEventPayload = {[key: string]: unknown};

type GetPayloads = () => ReadonlyArray<PointerEventPayload>;

/**
 * What a payload has that is not data. It is not visible in the payload,
 * because an application can copy `nativeEvent`, for example to log it.
 */
export type PointerEventPayloadExtras = Readonly<{
  // How many targets, from the target of the event up, can have a listener.
  listeningTargetCount: number,
  relatedInstanceHandle: unknown,
  rootTag: number,
  isDocumentElement: boolean,
  getCoalescedPayloads: GetPayloads | void,
  getPredictedPayloads: GetPayloads | void,
}>;

const EXTRAS_KEY = Symbol('PointerEventPayload[extras]');

export function getPointerEventPayloadExtras(
  payload: PointerEventPayload,
): PointerEventPayloadExtras | void {
  // $FlowExpectedError[prop-missing] symbol-keyed slot
  return payload[EXTRAS_KEY];
}

/**
 * Creates the payload of an event of the shared pointer events backend, which
 * is `event.nativeEvent`.
 *
 * `W3CPointerEvent::asJSIValue` calls this for every event, with the arguments
 * in this order. An object literal is many times faster than to set the
 * properties one after the other from native code.
 */
export default function createPointerEventPayload(
  target: number,
  timeStamp: number,
  pointerId: number,
  pointerType: string,
  isPrimary: boolean,
  clientX: number,
  clientY: number,
  screenX: number,
  screenY: number,
  offsetX: number,
  offsetY: number,
  movementX: number,
  movementY: number,
  width: number,
  height: number,
  pressure: number,
  tangentialPressure: number,
  tiltX: number,
  tiltY: number,
  twist: number,
  altitudeAngle: number,
  azimuthAngle: number,
  persistentDeviceId: number,
  button: number,
  buttons: number,
  detail: number,
  ctrlKey: boolean,
  shiftKey: boolean,
  altKey: boolean,
  metaKey: boolean,
  listeningTargetCount: number,
  relatedInstanceHandle: unknown,
  rootTag: number,
  isDocumentElement: boolean,
  getCoalescedPayloads: GetPayloads | void,
  getPredictedPayloads: GetPayloads | void,
): PointerEventPayload {
  const payload: PointerEventPayload = {
    target,
    timeStamp,
    pointerId,
    pointerType,
    isPrimary,
    clientX,
    clientY,
    // These are aliases of `clientX` and `clientY`. A surface does not scroll as
    // a whole, so the page is the viewport.
    x: clientX,
    y: clientY,
    pageX: clientX,
    pageY: clientY,
    screenX,
    screenY,
    offsetX,
    offsetY,
    movementX,
    movementY,
    width,
    height,
    pressure,
    tangentialPressure,
    tiltX,
    tiltY,
    twist,
    altitudeAngle,
    azimuthAngle,
    persistentDeviceId,
    button,
    buttons,
    detail,
    ctrlKey,
    shiftKey,
    altKey,
    metaKey,
  };
  const extras: PointerEventPayloadExtras = {
    listeningTargetCount,
    relatedInstanceHandle,
    rootTag,
    isDocumentElement,
    getCoalescedPayloads,
    getPredictedPayloads,
  };
  // $FlowExpectedError[prop-missing] symbol-keyed slot
  payload[EXTRAS_KEY] = extras;
  return payload;
}
