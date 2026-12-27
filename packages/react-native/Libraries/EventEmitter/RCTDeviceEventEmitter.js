/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 * @format
 */

import type {IEventEmitter} from '../vendor/emitter/EventEmitter';

import {beginEvent, endEvent, isEnabled} from '../Performance/Systrace';
import EventEmitter from '../vendor/emitter/EventEmitter';

// FIXME: use typed events
/* $FlowFixMe[unclear-type] unclear type of events */
type RCTDeviceEventDefinitions = {[name: string]: Array<any>};

let listenerRemovalCount = 0;

/**
 * Increases when `removeAllListeners()` removes listeners. Code that shares one
 * listener between many users compares it to notice that its listener may be
 * gone. `listenerCount()` cannot tell, because it counts listeners of others.
 */
export function getListenerRemovalCount(): number {
  return listenerRemovalCount;
}

/**
 * Global EventEmitter used by the native platform to emit events to JavaScript.
 * Events are identified by globally unique event names.
 *
 * NativeModules that emit events should instead subclass `NativeEventEmitter`.
 */
class RCTDeviceEventEmitterImpl extends EventEmitter<RCTDeviceEventDefinitions> {
  // Add systrace to RCTDeviceEventEmitter.emit method for debugging.
  // `beginEvent`/`endEvent` are used instead of `trace` so that no closures
  // are allocated when tracing is disabled (the common case); `trace` always
  // allocates a callback, which is costly on this hot path.
  emit<TEvent extends keyof RCTDeviceEventDefinitions>(
    eventType: TEvent,
    ...args: RCTDeviceEventDefinitions[TEvent]
  ): void {
    if (isEnabled()) {
      beginEvent(`RCTDeviceEventEmitter.emit#${eventType}`);
      try {
        super.emit(eventType, ...args);
      } finally {
        endEvent();
      }
    } else {
      super.emit(eventType, ...args);
    }
  }

  removeAllListeners<TEvent extends keyof RCTDeviceEventDefinitions>(
    eventType?: ?TEvent,
  ): void {
    if (eventType == null || this.listenerCount(eventType) > 0) {
      listenerRemovalCount++;
    }
    super.removeAllListeners(eventType);
  }
}
const RCTDeviceEventEmitter: IEventEmitter<RCTDeviceEventDefinitions> =
  new RCTDeviceEventEmitterImpl();

Object.defineProperty(global, '__rctDeviceEventEmitter', {
  configurable: true,
  value: RCTDeviceEventEmitter,
});

export default RCTDeviceEventEmitter as IEventEmitter<RCTDeviceEventDefinitions>;
