/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {TimerMock} from '@react-native/fantom';

import * as Fantom from '@react-native/fantom';

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

let timers: TimerMock;

beforeEach(() => {
  timers = Fantom.installTimerMock();
});

afterEach(() => {
  timers.uninstall();
});

describe('setTimeout', () => {
  it('does not fire before the delay elapses', () => {
    const callback = jest.fn();
    setTimeout(callback, 100);

    timers.advanceTimersByTime(99);

    expect(callback).toHaveBeenCalledTimes(0);
  });

  it('fires once after the delay elapses', () => {
    const callback = jest.fn();
    setTimeout(callback, 100);

    timers.advanceTimersByTime(100);

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('does not fire again after firing once', () => {
    const callback = jest.fn();
    setTimeout(callback, 100);

    timers.advanceTimersByTime(1000);
    timers.advanceTimersByTime(1000);

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('passes additional arguments to the callback', () => {
    const callback = jest.fn();
    setTimeout(callback, 100, 'a', 'b');

    timers.advanceTimersByTime(100);

    expect(callback).toHaveBeenCalledWith('a', 'b');
  });

  it('fires multiple timers in order of their due time', () => {
    const calls: Array<string> = [];
    setTimeout(() => calls.push('second'), 200);
    setTimeout(() => calls.push('first'), 100);

    timers.advanceTimersByTime(200);

    expect(calls).toEqual(['first', 'second']);
  });

  it('runs timers scheduled by other timers on the next advance', () => {
    const callback = jest.fn();
    setTimeout(() => {
      setTimeout(callback, 100);
    }, 100);

    timers.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledTimes(0);

    timers.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe('clearTimeout', () => {
  it('prevents a pending timer from firing', () => {
    const callback = jest.fn();
    const id = setTimeout(callback, 100);

    clearTimeout(id);
    timers.advanceTimersByTime(1000);

    expect(callback).toHaveBeenCalledTimes(0);
  });
});

describe('setInterval', () => {
  it('fires once per interval', () => {
    const callback = jest.fn();
    const id = setInterval(callback, 100);

    timers.advanceTimersByTime(350);

    expect(callback).toHaveBeenCalledTimes(3);

    clearInterval(id);
  });

  it('keeps firing across multiple advances until cleared', () => {
    const callback = jest.fn();
    const id = setInterval(callback, 100);

    timers.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledTimes(1);

    timers.advanceTimersByTime(200);
    expect(callback).toHaveBeenCalledTimes(3);

    clearInterval(id);
  });
});

describe('clearInterval', () => {
  it('stops a recurring timer from firing again', () => {
    const callback = jest.fn();
    const id = setInterval(callback, 100);

    timers.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledTimes(1);

    clearInterval(id);
    timers.advanceTimersByTime(1000);

    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe('setImmediate', () => {
  it('runs in microtask order, including callbacks scheduled by a callback', () => {
    const calls: Array<string> = [];

    Fantom.runTask(() => {
      setImmediate((value: string) => {
        calls.push(value);
        setImmediate(() => calls.push('nested'));
      }, 'first');
      queueMicrotask(() => calls.push('microtask'));
      setImmediate(() => calls.push('second'));
    });

    expect(calls).toEqual(['first', 'microtask', 'second', 'nested']);
  });
});

describe('clearImmediate', () => {
  it('can cancel a pending callback from another callback', () => {
    const callback = jest.fn();

    Fantom.runTask(() => {
      setImmediate(() => {
        clearImmediate(second);
        clearImmediate(second);
        const nested = setImmediate(callback);
        clearImmediate(nested);
      });
      const second = setImmediate(callback);
    });

    expect(callback).not.toHaveBeenCalled();
  });

  it('ignores a handle cleared before it was issued', () => {
    const callback = jest.fn();

    Fantom.runTask(() => {
      const id = setImmediate(() => {});
      clearImmediate(id + 1);
      setImmediate(callback);
    });

    expect(callback).toHaveBeenCalledTimes(1);
  });

  describe('when the handle is not pending', () => {
    afterEach(() => jest.restoreAllMocks());

    it('does not store cancellations during or after execution', () => {
      // No future microtask can remove these entries.
      const add = jest.spyOn(Set.prototype, 'add');
      let id = 0;

      Fantom.runTask(() => {
        id = setImmediate(() => clearImmediate(id));
      });
      clearImmediate(id);

      expect(add).not.toHaveBeenCalledWith(id);
    });

    it('does not store fractional handles in the pending range', () => {
      const add = jest.spyOn(Set.prototype, 'add');
      let id = 0;

      Fantom.runTask(() => {
        id = setImmediate(() => {});
        clearImmediate(id + 0.5);
      });

      expect(add).not.toHaveBeenCalledWith(id + 0.5);
    });
  });
});
