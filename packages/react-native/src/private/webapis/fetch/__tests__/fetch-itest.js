/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {Root, TimerMock} from '@react-native/fantom';

import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {useEffect, useLayoutEffect, useState} from 'react';
import {DeviceEventEmitter, Networking, View} from 'react-native';

const URL_A = 'https://example.com/a';
const URL_B = 'https://example.com/b';

describe('fetch', () => {
  let timers: TimerMock;

  beforeEach(() => {
    timers = Fantom.installTimerMock();
  });

  afterEach(() => {
    timers.uninstall();
    jest.restoreAllMocks();
  });

  describe('settling', () => {
    let lastRequestId = 0;

    beforeEach(() => {
      jest
        .spyOn(Networking, 'sendRequest')
        .mockImplementation((...args) => args[8](++lastRequestId));
      jest.spyOn(Networking, 'abortRequest').mockImplementation(() => {});
    });

    function emitEnd(
      requestId: number,
      status: number,
      error: string = '',
      didTimeOut: boolean = false,
    ): void {
      DeviceEventEmitter.emit('didReceiveNetworkResponse', [
        requestId,
        status,
        {},
        URL_A,
      ]);
      DeviceEventEmitter.emit('didCompleteNetworkResponse', [
        requestId,
        error,
        didTimeOut,
      ]);
    }

    // Native code sends its events in tasks of immediate priority.
    function scheduleEnd(...args: Parameters<typeof emitEnd>): void {
      const {unstable_ImmediatePriority, unstable_scheduleCallback} =
        global.nativeRuntimeScheduler;
      unstable_scheduleCallback(unstable_ImmediatePriority, () => {
        emitEnd(...args);
      });
    }

    it('resolves without waiting for a timer', () => {
      const onResolve = jest.fn();
      const onReject = jest.fn();
      Fantom.runTask(() => {
        fetch(URL_A).then(onResolve, onReject);
      });

      Fantom.runTask(() => emitEnd(lastRequestId, 200));

      expect(onResolve).toHaveBeenCalledTimes(1);
      expect(onReject).not.toHaveBeenCalled();
    });

    it('rejects without waiting for a timer', () => {
      const errors: Array<string> = [];
      Fantom.runTask(() => {
        fetch(URL_A).catch(error => errors.push(String(error)));
      });
      Fantom.runTask(() => emitEnd(lastRequestId, 0, 'No connection'));
      Fantom.runTask(() => {
        fetch(URL_A).catch(error => errors.push(String(error)));
      });
      Fantom.runTask(() => emitEnd(lastRequestId, 0, 'Too late', true));

      expect(errors).toEqual([
        'TypeError: Network request failed',
        'TypeError: Network request timed out',
      ]);
    });

    it('rejects in a task after the one that aborts the request', () => {
      const log: Array<string> = [];
      const controller = new AbortController();
      Fantom.runTask(() => {
        fetch(URL_A, {signal: controller.signal}).catch(error => {
          log.push(String(error));
        });
      });

      Fantom.runTask(() => {
        controller.abort();
        queueMicrotask(() => {
          log.push('end of the task');
        });
      });

      expect(log).toEqual(['end of the task', 'AbortError: Aborted']);
      expect(Networking.abortRequest).toHaveBeenCalledWith(lastRequestId);
    });

    it('reports a response with an invalid status once', () => {
      const onSettle = jest.fn();
      Fantom.runTask(() => {
        fetch(URL_A).then(onSettle, onSettle);
      });

      expect(() => {
        Fantom.runTask(() => emitEnd(lastRequestId, 0));
      }).toThrow(
        "Failed to construct 'Response': The status provided (0) is outside the range [200, 599].",
      );
      timers.advanceTimersByTime(100);

      expect(onSettle).not.toHaveBeenCalled();
    });

    describe('when JavaScript is busy', () => {
      let log: Array<string>;
      let root: ?Root;

      beforeEach(() => {
        log = [];
      });

      afterEach(() => {
        root?.destroy();
        root = null;
      });

      function render(element: React.MixedElement): void {
        const newRoot = Fantom.createRoot();
        root = newRoot;
        Fantom.runTask(() => newRoot.render(element));
      }

      it('resolves in the next frame at the latest', () => {
        const {unstable_NormalPriority, unstable_scheduleCallback} =
          global.nativeRuntimeScheduler;
        Fantom.runTask(() => {
          fetch(URL_A).then(
            () => log.push('response'),
            error => log.push(String(error)),
          );
        });

        unstable_scheduleCallback(unstable_NormalPriority, () => {
          log.push('task from before the response');
        });
        emitEnd(lastRequestId, 200);
        timers.advanceTimersByTime(100);

        expect(log).toEqual(['response', 'task from before the response']);
      });

      it('lets React commit the updates from before the request first', () => {
        function Screen() {
          const [isLoading, setIsLoading] = useState(false);
          useLayoutEffect(() => {
            log.push(isLoading ? 'commit with spinner' : 'commit');
          }, [isLoading]);
          useEffect(() => {
            setIsLoading(true);
            fetch(URL_A).then(
              () => log.push('response'),
              error => log.push(String(error)),
            );
            scheduleEnd(lastRequestId, 200);
          }, []);
          return <View />;
        }

        render(<Screen />);

        expect(log).toEqual(['commit', 'commit with spinner', 'response']);
      });

      it('lets React render once for responses that wait together', () => {
        function Screen() {
          const [responses, setResponses] = useState(0);
          useLayoutEffect(() => {
            log.push(`commit with ${responses} responses`);
          }, [responses]);
          useEffect(() => {
            for (let i = 0; i < 3; i++) {
              fetch(URL_A).then(
                () => setResponses(count => count + 1),
                error => log.push(String(error)),
              );
              scheduleEnd(lastRequestId, 200);
            }
          }, []);
          return <View />;
        }

        render(<Screen />);

        expect(log).toEqual([
          'commit with 0 responses',
          'commit with 3 responses',
        ]);
      });
    });
  });

  describe('compared with the function of whatwg-fetch', () => {
    // React Native has to load `whatwg-fetch`, so read the global first.
    const reactNativeFetch = global.fetch;
    const polyfillFetch: typeof fetch = require('whatwg-fetch')
      .fetch as $FlowFixMe;
    const OriginalXMLHttpRequest = global.XMLHttpRequest;
    let calls: Array<ReadonlyArray<unknown>>;
    let requests: Array<FakeXMLHttpRequest>;

    // Notes down what it is told to do. The tests decide how it ends.
    class FakeXMLHttpRequest {
      readyState: number = 0;
      status: number = 200;
      statusText: string = 'OK';
      responseHeaders: ?string = 'Content-Type: text/plain\r\n';
      responseURL: string = URL_A;
      responseType: string = '';
      response: string = 'response';
      responseText: string = 'response text';
      withCredentials: ?boolean;
      onload: () => void = () => {};
      onabort: () => void = () => {};
      onreadystatechange: ?() => void;

      constructor() {
        requests.push(this);
      }

      open(...args: ReadonlyArray<unknown>): void {
        calls.push(['open', ...args]);
      }

      setRequestHeader(...args: ReadonlyArray<unknown>): void {
        calls.push(['setRequestHeader', ...args]);
      }

      send(body: unknown): void {
        const {responseType, withCredentials} = this;
        calls.push(['send', body, {responseType, withCredentials}]);
      }

      abort(): void {
        calls.push(['abort']);
        this.onabort();
      }

      getAllResponseHeaders(): ?string {
        return this.responseHeaders;
      }

      end(): void {
        this.readyState = 4;
        this.onreadystatechange?.();
        this.onload();
      }
    }

    beforeEach(() => {
      // $FlowExpectedError[cannot-write]
      global.XMLHttpRequest = FakeXMLHttpRequest;
      jest.spyOn(console, 'warn').mockImplementation((...args) => {
        calls.push(['console.warn', ...args]);
      });
    });

    afterEach(() => {
      // $FlowExpectedError[cannot-write]
      global.XMLHttpRequest = OriginalXMLHttpRequest;
    });

    type Case = Readonly<{
      name: string,
      input: () => $FlowFixMe,
      init?: () => $FlowFixMe,
      end?: (request: FakeXMLHttpRequest) => void,
      error?: string,
    }>;

    function run(
      implementation: typeof fetch,
      {input, init, end = request => request.end()}: Case,
    ): {calls: ReadonlyArray<unknown>, result: unknown, error: ?string} {
      let result: unknown = 'pending';
      let error: ?string;
      calls = [];
      requests = [];
      Fantom.runTask(() => {
        implementation(input(), init?.())
          .then(async response => {
            const {headers, ok, status, statusText, type, url} = response;
            result = {
              body: await response.text(),
              headers: [...headers],
              ok,
              status,
              statusText,
              type,
              url,
            };
          })
          .catch(reason => {
            error = String(reason);
          });
      });
      if (calls.some(([name]) => name === 'send')) {
        Fantom.runTask(() => requests.forEach(end));
      }
      timers.advanceTimersByTime(100);
      return {calls, error, result};
    }

    it('has the same properties', () => {
      expect(reactNativeFetch).not.toBe(polyfillFetch);
      expect(reactNativeFetch.length).toBe(polyfillFetch.length);
      // $FlowFixMe[prop-missing]
      expect(reactNativeFetch.polyfill).toBe(polyfillFetch.polyfill);
    });

    let controller: AbortController;

    for (const testCase of [
      // Requests
      {name: 'a string', input: () => URL_A},
      {name: 'a URL', input: () => new URL(URL_A)},
      {
        name: 'a Request',
        input: () =>
          new Request(URL_A, {
            method: 'PUT',
            body: 'body',
            headers: {'X-One': '1'},
            credentials: 'omit',
          }),
      },
      {
        name: 'a Request and other options',
        input: () => new Request(URL_A, {method: 'POST', body: 'body'}),
        init: () => ({headers: {'X-Two': '2'}, credentials: 'include'}),
      },
      {
        name: 'headers in an object',
        input: () => URL_A,
        init: () => ({
          method: 'POST',
          body: 'body',
          headers: {'X-One': 1, accept: 'text/plain'},
        }),
      },
      {
        name: 'headers in an array',
        input: () => URL_A,
        init: () => ({headers: [['X-One', '1']]}),
      },
      {
        name: 'headers in a Headers object',
        input: () => URL_A,
        init: () => ({headers: new Headers({'X-One': '1'})}),
      },
      {
        name: 'headers with an invalid name',
        input: () => URL_A,
        init: () => ({headers: {'X One': '1'}}),
        error: 'TypeError: Invalid character in header field name: "X One"',
      },
      {
        name: 'null as headers',
        input: () => URL_A,
        init: () => ({headers: null}),
        error: 'TypeError: Cannot convert null value to object',
      },
      {
        name: 'URLSearchParams',
        input: () => URL_A,
        init: () => ({method: 'POST', body: new URLSearchParams({a: '1'})}),
      },
      {
        name: 'a typed array',
        input: () => URL_A,
        init: () => ({method: 'POST', body: new Uint8Array([1, 2])}),
      },
      {
        name: 'a body with GET',
        input: () => URL_A,
        init: () => ({body: 'body'}),
        error: 'TypeError: Body not allowed for GET or HEAD requests',
      },

      // Responses
      {
        name: 'an error of the server',
        input: () => URL_A,
        end: (request: FakeXMLHttpRequest) => {
          request.status = 500;
          request.statusText = 'Internal Server Error';
          request.end();
        },
      },
      {
        name: 'a response from another URL',
        input: () => URL_A,
        end: (request: FakeXMLHttpRequest) => {
          request.responseURL = URL_B;
          request.end();
        },
      },
      {
        name: 'a response with its URL in a header',
        input: () => URL_A,
        end: (request: FakeXMLHttpRequest) => {
          // $FlowExpectedError[incompatible-type]
          delete request.responseURL;
          request.responseHeaders = `X-Request-URL: ${URL_B}`;
          request.end();
        },
      },
      {
        name: 'unusual response headers',
        input: () => URL_A,
        end: (request: FakeXMLHttpRequest) => {
          request.responseHeaders = [
            'X-Twice: 1',
            'X-Twice: 2',
            'X-Folded: 1\r\n 2',
            'X-Line-Break: 1\n2',
            'X-Colon:  a:b ',
            ' X-Space : 1',
            'X Invalid: 1',
            ': without a name',
            '',
          ].join('\r\n');
          request.end();
        },
      },
      {
        name: 'no response headers',
        input: () => URL_A,
        end: (request: FakeXMLHttpRequest) => {
          request.responseHeaders = null;
          request.end();
        },
      },
      {
        name: 'a request that only has responseText',
        input: () => URL_A,
        end: (request: FakeXMLHttpRequest) => {
          // $FlowExpectedError[incompatible-type]
          delete request.response;
          request.end();
        },
      },
      {
        name: 'a local file',
        input: () => 'file:///a.txt',
        end: (request: FakeXMLHttpRequest) => {
          request.status = 0;
          request.end();
        },
      },
      {
        name: 'a local file with a status',
        input: () => 'file:///a.txt',
        end: (request: FakeXMLHttpRequest) => {
          request.status = 404;
          request.end();
        },
      },

      // Signals
      {
        name: 'a signal that is aborted before the request',
        input: () => URL_A,
        init: () => {
          controller = new AbortController();
          controller.abort();
          return {signal: controller.signal};
        },
        error: 'AbortError: Aborted',
      },
      {
        name: 'a signal of a Request that is aborted before the response',
        input: () => {
          controller = new AbortController();
          return new Request(URL_A, {signal: controller.signal});
        },
        end: () => controller.abort(),
        error: 'AbortError: Aborted',
      },
      {
        name: 'a signal that is aborted after the response',
        input: () => URL_A,
        init: () => {
          controller = new AbortController();
          return {signal: controller.signal};
        },
        end: (request: FakeXMLHttpRequest) => {
          request.end();
          controller.abort();
        },
      },
    ] as Array<Case>) {
      it(`handles ${testCase.name} in the same way`, () => {
        const actual = run(reactNativeFetch, testCase);
        expect(actual).toEqual(run(polyfillFetch, testCase));
        expect(actual.error).toBe(testCase.error);
      });
    }
  });
});
