/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 * @oncall react_native
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import isUnreachable from '../../../src/private/__tests__/utilities/isUnreachable';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import {DeviceEventEmitter, Networking} from 'react-native';

const NETWORK_EVENTS = [
  'didSendNetworkData',
  'didReceiveNetworkResponse',
  'didReceiveNetworkData',
  'didReceiveNetworkIncrementalData',
  'didReceiveNetworkDataProgress',
  'didCompleteNetworkResponse',
];

// `XMLHttpRequest` is set up as a global by the default environment (via
// `setUpXHR`), so these tests use the public global rather than importing the
// internal module. Fantom's HTTP client stub does not deliver responses, so
// they cover the synchronous XMLHttpRequest lifecycle and validation logic, and
// the tests of response/progress/load/error events emit the native events.
describe('XMLHttpRequest', () => {
  it('transitions to OPENED after open()', () => {
    const xhr = new XMLHttpRequest();
    expect(xhr.readyState).toBe(XMLHttpRequest.UNSENT);

    xhr.open('GET', 'https://example.com/data');
    expect(xhr.readyState).toBe(XMLHttpRequest.OPENED);
  });

  it('throws for synchronous requests', () => {
    const xhr = new XMLHttpRequest();
    expect(() => {
      xhr.open('GET', 'https://example.com', false);
    }).toThrow('Synchronous http requests are not supported');
  });

  it('throws when opening an empty url', () => {
    const xhr = new XMLHttpRequest();
    expect(() => {
      xhr.open('GET', '');
    }).toThrow('Cannot load an empty url');
  });

  it('throws when setting a request header before open()', () => {
    const xhr = new XMLHttpRequest();
    expect(() => {
      xhr.setRequestHeader('Content-Type', 'application/json');
    }).toThrow('Request has not been opened');
  });

  it('accepts request headers after open()', () => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'https://example.com');
    expect(() => {
      xhr.setRequestHeader('Content-Type', 'application/json');
    }).not.toThrow();
  });

  it('throws when sending before open()', () => {
    const xhr = new XMLHttpRequest();
    expect(() => {
      xhr.send();
    }).toThrow('Request has not been opened');
  });

  it('exposes an empty responseText before loading', () => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'https://example.com');
    expect(xhr.responseText).toBe('');
    expect(xhr.status).toBe(0);
    expect(xhr.getAllResponseHeaders()).toBe(null);
  });

  it('supports setting a valid responseType before send', () => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'https://example.com');
    xhr.responseType = 'json';
    expect(xhr.responseType).toBe('json');
  });

  it('exposes the upload object and fires onreadystatechange when opened', () => {
    const xhr = new XMLHttpRequest();
    const onReadyStateChange = jest.fn();
    xhr.onreadystatechange = onReadyStateChange;

    xhr.open('GET', 'https://example.com');

    // Opening advances readyState to OPENED, firing readystatechange.
    expect(onReadyStateChange).toHaveBeenCalled();
    expect(xhr.upload).toBeDefined();
  });

  describe('native events', () => {
    let events: Array<string>;
    let requestIdCallbacks: Array<(requestId: number) => void>;
    let sendRequest: JestMockFn<$FlowFixMe, void>;
    let abortRequest: JestMockFn<$FlowFixMe, void>;

    beforeEach(() => {
      events = [];
      requestIdCallbacks = [];
      sendRequest = jest
        .spyOn(Networking, 'sendRequest')
        .mockImplementation((...args) => {
          requestIdCallbacks.push(args[8]);
        });
      abortRequest = jest
        .spyOn(Networking, 'abortRequest')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      // $FlowExpectedError[prop-missing]
      XMLHttpRequest.__setInterceptor_DO_NOT_USE(null);
      jest.restoreAllMocks();
      DeviceEventEmitter.removeAllListeners();
    });

    function createRequest(name: string): XMLHttpRequest {
      const xhr = new XMLHttpRequest();
      for (const type of [
        'readystatechange',
        'progress',
        'load',
        'error',
        'timeout',
        'abort',
        'loadend',
      ]) {
        xhr.addEventListener(type, () => {
          events.push(`${name} ${type} ${xhr.readyState}`);
        });
      }
      xhr.upload.addEventListener('progress', () => {
        events.push(`${name} upload progress`);
      });
      return xhr;
    }

    // Sends a request. Android has its id at once, iOS gets it later.
    function send(xhr: XMLHttpRequest, requestId?: number): void {
      xhr.open('GET', 'https://example.com');
      xhr.send();
      if (requestId != null) {
        nullthrows(requestIdCallbacks.at(-1))(requestId);
      }
    }

    function getListenerCounts(): Array<number> {
      return NETWORK_EVENTS.map(type => DeviceEventEmitter.listenerCount(type));
    }

    // The ids that the interceptor hears of from now on.
    function interceptRequestIds(): Array<number> {
      const requestIds: Array<number> = [];
      // $FlowExpectedError[prop-missing]
      XMLHttpRequest.__setInterceptor_DO_NOT_USE({
        requestSent: (requestId: number) => {
          requestIds.push(requestId);
        },
        responseReceived: () => {},
        dataReceived: () => {},
        loadingFinished: () => {},
        loadingFailed: () => {},
      });
      return requestIds;
    }

    it('reach only the request with their id', () => {
      const first = createRequest('first');
      const second = createRequest('second');
      send(first, 0);
      send(second, 1);
      events = [];

      DeviceEventEmitter.emit('didSendNetworkData', [1, 5, 5]);
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [0, 200, {}, null]);
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [1, 404, {}, null]);
      DeviceEventEmitter.emit('didReceiveNetworkIncrementalData', [
        1,
        'b',
        1,
        1,
      ]);
      DeviceEventEmitter.emit('didReceiveNetworkDataProgress', [0, 1, 1]);
      DeviceEventEmitter.emit('didReceiveNetworkData', [0, 'a']);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);

      expect(events).toEqual([
        'second upload progress',
        'first readystatechange 2',
        'second readystatechange 2',
        'second readystatechange 3',
        'second progress 3',
        'first progress 2',
        'first readystatechange 3',
        'second readystatechange 4',
        'second load 4',
        'second loadend 4',
        'first readystatechange 4',
        'first load 4',
        'first loadend 4',
      ]);
      expect([first.status, first.responseText]).toEqual([200, 'a']);
      expect([second.status, second.responseText]).toEqual([404, 'b']);
    });

    it('call one listener, however many requests are in flight', () => {
      let calls = 0;
      jest
        .spyOn(Networking, 'addListener')
        .mockImplementation((type, listener) =>
          DeviceEventEmitter.addListener(type, (...args) => {
            calls++;
            listener(...args);
          }),
        );
      for (let requestId = 0; requestId < 10; requestId++) {
        send(createRequest(`request ${requestId}`), requestId);
        // Nobody listens to this event, so the call removes nothing.
        DeviceEventEmitter.removeAllListeners('otherEvent');
      }
      events = [];

      DeviceEventEmitter.emit('didReceiveNetworkResponse', [7, 200, {}, null]);

      expect(events).toEqual(['request 7 readystatechange 2']);
      expect(calls).toBe(1);
    });

    for (const [ending, end] of [
      ['success', () => [0, null]],
      ['an error', () => [0, 'No connection', false]],
      ['a timeout', () => [0, 'Timed out', true]],
    ]) {
      it(`have no listeners left after ${ending}`, () => {
        send(createRequest('first'), 0);
        send(createRequest('second'), 1);

        DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);
        expect(getListenerCounts()).toEqual([1, 1, 1, 1, 1, 1]);

        DeviceEventEmitter.emit('didCompleteNetworkResponse', end());
        expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
      });
    }

    it('have no listeners left after abort()', () => {
      const xhr = createRequest('request');
      send(xhr, 0);

      xhr.abort();
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);

      expect(events).toEqual([
        'request readystatechange 1',
        'request readystatechange 4',
        'request abort 4',
        'request loadend 4',
      ]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('are ignored until the request id is known', () => {
      const xhr = createRequest('request');
      send(xhr);
      events = [];

      DeviceEventEmitter.emit('didSendNetworkData', [0, 1, 1]);
      expect(events).toEqual([]);

      requestIdCallbacks[0](0);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);
      expect(events).toEqual([
        'request readystatechange 4',
        'request load 4',
        'request loadend 4',
      ]);
    });

    it('do not reach an aborted request whose id arrives late', () => {
      const xhr = createRequest('request');
      send(xhr);
      xhr.abort();
      events = [];

      requestIdCallbacks[0](0);
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [0, 200, {}, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);

      expect(events).toEqual([]);
      expect(abortRequest.mock.calls).toEqual([[0]]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('do not reach the next request of an object that was aborted', () => {
      const requestIds = interceptRequestIds();
      const xhr = createRequest('request');
      send(xhr);
      xhr.abort();
      send(xhr);
      events = [];

      requestIdCallbacks[0](0);
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [0, 500, {}, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, 'Old', false]);
      expect(events).toEqual([]);

      requestIdCallbacks[1](1);
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [1, 200, {}, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);
      expect(events).toEqual([
        'request readystatechange 2',
        'request readystatechange 4',
        'request load 4',
        'request loadend 4',
      ]);
      expect(xhr.status).toBe(200);
      expect(abortRequest.mock.calls).toEqual([[0]]);
      expect(requestIds).toEqual([1]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('reach the next request of an aborted object if its id arrives first', () => {
      const requestIds = interceptRequestIds();
      const xhr = createRequest('request');
      send(xhr);
      xhr.abort();
      send(xhr);
      events = [];

      requestIdCallbacks[1](0);
      requestIdCallbacks[0](1);
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [1, 500, {}, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, 'Old', false]);
      expect(events).toEqual([]);

      DeviceEventEmitter.emit('didReceiveNetworkResponse', [0, 200, {}, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);
      expect(events).toEqual([
        'request readystatechange 2',
        'request readystatechange 4',
        'request load 4',
        'request loadend 4',
      ]);
      expect(xhr.status).toBe(200);
      expect(abortRequest.mock.calls).toEqual([[1]]);
      expect(requestIds).toEqual([0]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('reach requests that are sent by a handler', () => {
      const first = createRequest('first');
      const second = createRequest('second');
      first.onload = () => {
        send(second, 1);
      };
      send(first, 0);
      events = [];

      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);

      expect(events).toEqual([
        'first readystatechange 4',
        'first load 4',
        'second readystatechange 1',
        'first loadend 4',
        'second readystatechange 4',
        'second load 4',
        'second loadend 4',
      ]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('go on after a handler throws', () => {
      const first = createRequest('first');
      const second = createRequest('second');
      first.onload = () => {
        throw new Error('Thrown by a handler');
      };
      send(first, 0);
      send(second, 1);
      events = [];

      expect(() => {
        Fantom.runTask(() => {
          DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);
          DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);
        });
      }).toThrow('Thrown by a handler');

      expect(events).toEqual([
        'first readystatechange 4',
        'first load 4',
        'first loadend 4',
        'second readystatechange 4',
        'second load 4',
        'second loadend 4',
      ]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('reach later requests after DeviceEventEmitter.removeAllListeners()', () => {
      send(createRequest('first'), 0);
      DeviceEventEmitter.removeAllListeners();
      send(createRequest('second'), 1);
      events = [];

      // The first request may have missed events, so it must not go on.
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);

      expect(events).toEqual([
        'second readystatechange 4',
        'second load 4',
        'second loadend 4',
      ]);
      expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    for (const type of [null, ...NETWORK_EVENTS]) {
      it(`reach later requests if other code replaces the listeners of ${type ?? 'all events'}`, () => {
        const types = type == null ? NETWORK_EVENTS : [type];
        const first = createRequest('first');
        send(first, 0);
        DeviceEventEmitter.removeAllListeners(type);
        const subscriptions = types.map(replacedType =>
          DeviceEventEmitter.addListener(replacedType, () => {}),
        );
        send(createRequest('second'), 1);
        events = [];

        DeviceEventEmitter.emit('didSendNetworkData', [1, 1, 1]);
        DeviceEventEmitter.emit('didReceiveNetworkResponse', [
          1,
          200,
          {},
          null,
        ]);
        DeviceEventEmitter.emit('didReceiveNetworkIncrementalData', [
          1,
          'a',
          1,
          2,
        ]);
        DeviceEventEmitter.emit('didReceiveNetworkDataProgress', [1, 2, 2]);
        DeviceEventEmitter.emit('didReceiveNetworkData', [1, 'ab']);
        DeviceEventEmitter.emit('didCompleteNetworkResponse', [1, null]);

        expect(events).toEqual([
          'second upload progress',
          'second readystatechange 2',
          'second readystatechange 3',
          'second progress 3',
          'second progress 3',
          'second readystatechange 3',
          'second readystatechange 4',
          'second load 4',
          'second loadend 4',
        ]);

        // The first request only misses the events that lost their listener.
        DeviceEventEmitter.emit('didCompleteNetworkResponse', [0, null]);
        expect(first.readyState).toBe(
          types.includes('didCompleteNetworkResponse') ? 1 : 4,
        );

        first.abort();
        subscriptions.forEach(subscription => subscription.remove());
        expect(getListenerCounts()).toEqual([0, 0, 0, 0, 0, 0]);
      });
    }

    it('are delivered once if a mock of addListener() returns nothing', () => {
      let listeners = [];
      jest
        .spyOn(Networking, 'addListener')
        .mockImplementation((type, listener) => {
          listeners.push({type, listener});
        });
      const emit = (type: string, args: unknown) => {
        listeners
          .filter(entry => entry.type === type)
          .forEach(entry => entry.listener(args));
      };
      send(createRequest('first'), 0);
      send(createRequest('second'), 1);
      emit('didCompleteNetworkResponse', [0, null]);
      emit('didCompleteNetworkResponse', [1, null]);
      send(createRequest('third'), 2);
      events = [];

      emit('didReceiveNetworkIncrementalData', [2, 'a', 1, 1]);

      expect(events).toEqual(['third readystatechange 3', 'third progress 3']);

      // A new mock, like that of another test, while the third is in flight.
      listeners = [];
      send(createRequest('fourth'), 3);
      events = [];

      emit('didCompleteNetworkResponse', [3, null]);

      expect(events).toEqual([
        'fourth readystatechange 4',
        'fourth load 4',
        'fourth loadend 4',
      ]);
    });

    it('do not keep finished requests alive', () => {
      const finished: Array<WeakRef<XMLHttpRequest>> = [];
      Fantom.runTask(() => {
        for (let requestId = 0; requestId < 3; requestId++) {
          const xhr = createRequest('request');
          finished.push(new WeakRef(xhr));
          send(xhr, requestId);
        }
        // Another request keeps the listeners.
        send(createRequest('waiting'), 3);
        for (let requestId = 0; requestId < 3; requestId++) {
          DeviceEventEmitter.emit('didCompleteNetworkResponse', [
            requestId,
            null,
          ]);
        }
        requestIdCallbacks = [];
        sendRequest.mockClear();
      });

      expect(finished.map(ref => isUnreachable(ref))).toEqual([
        true,
        true,
        true,
      ]);
    });
  });
});
