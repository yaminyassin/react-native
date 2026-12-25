/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Adapted from whatwg-fetch v3.6.20
 * Copyright (c) 2014-2023 GitHub, Inc.
 * Licensed under the MIT license.
 * https://github.com/JakeChampion/fetch
 *
 * @flow strict
 * @format
 */

import {DOMException, Headers, Request, Response} from 'whatwg-fetch';

/**
 * Runs the callback in a task of normal priority, or in the next frame if that
 * comes first.
 *
 * `whatwg-fetch` settles its promises in `setTimeout(…, 0)`, which works around
 * a bug in Internet Explorer 11. In React Native, such a timer always waits for
 * the next frame, and on Android for as long as the activity is paused.
 *
 * Settling them in the event of the request would be too early: if JavaScript
 * was busy when the response arrived, React still has to commit the updates
 * from before the request. It does so in tasks of normal priority, too, and
 * these run in order.
 */
function settle(callback: () => void): void {
  // Only exists in the native runtime, not in Jest.
  const scheduler = global.nativeRuntimeScheduler;
  const run = () => {
    clearTimeout(timer);
    scheduler?.unstable_cancelCallback(task);
    callback();
  };
  const timer = setTimeout(run, 0);
  const task = scheduler?.unstable_scheduleCallback(
    scheduler.unstable_NormalPriority,
    run,
  );
}

function parseHeaders(rawHeaders: string): Headers {
  const headers = new Headers();
  // A line that starts with a space or a tab continues the line before it.
  // https://tools.ietf.org/html/rfc7230#section-3.2
  const lines = rawHeaders.replace(/\r?\n[\t ]+/g, ' ').split('\r');
  for (const line of lines) {
    const [name, ...value] = line.split(':');
    if (name.trim()) {
      try {
        headers.append(name.trim(), value.join(':').trim());
      } catch (error) {
        console.warn('Response ' + error.message);
      }
    }
  }
  return headers;
}

/**
 * The `fetch` of `whatwg-fetch`, except for the time at which it settles.
 */
export default function fetch(
  input: RequestInfo,
  init?: RequestInit,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    // $FlowFixMe[incompatible-type] The types of the package are too narrow.
    // $FlowFixMe[incompatible-exact]
    const request = new Request(input, init);
    const {signal} = request;

    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();

    xhr.onload = () => {
      const {status, statusText} = xhr;
      const headers = parseHeaders(xhr.getAllResponseHeaders() || '');
      // Local files don't have an HTTP status.
      const isLocalFile =
        request.url.startsWith('file://') && (status < 200 || status > 599);
      const options = {
        headers,
        status: isLocalFile ? 200 : status,
        statusText,
        url:
          'responseURL' in xhr ? xhr.responseURL : headers.get('X-Request-URL'),
      };
      const body = 'response' in xhr ? xhr.response : xhr.responseText;
      settle(() => {
        // $FlowFixMe[incompatible-type] The package doesn't declare `url`.
        resolve(new Response(body, options));
      });
    };

    xhr.onerror = () => {
      settle(() => {
        reject(new TypeError('Network request failed'));
      });
    };

    xhr.ontimeout = () => {
      settle(() => {
        reject(new TypeError('Network request timed out'));
      });
    };

    xhr.onabort = () => {
      settle(() => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    };

    xhr.open(request.method, request.url || global.location?.href || '', true);

    if (request.credentials === 'include') {
      xhr.withCredentials = true;
    } else if (request.credentials === 'omit') {
      xhr.withCredentials = false;
    }

    if ('responseType' in xhr) {
      // `whatwg-fetch` only defines `blob()` if the runtime can create a `Blob`.
      xhr.responseType = 'blob' in Response.prototype ? 'blob' : 'arraybuffer';
    }

    const names = new Set<string>();
    if (
      init &&
      typeof init.headers === 'object' &&
      !(
        init.headers instanceof Headers ||
        (global.Headers && init.headers instanceof global.Headers)
      )
    ) {
      // Pass on the names as they were written. `Request` has checked them.
      const initHeaders = init.headers as $FlowFixMe;
      for (const name of Object.getOwnPropertyNames(initHeaders)) {
        names.add(name.toLowerCase());
        xhr.setRequestHeader(name, String(initHeaders[name]));
      }
    }
    request.headers.forEach((value, name) => {
      if (!names.has(name)) {
        xhr.setRequestHeader(name, value);
      }
    });

    if (signal) {
      const abortXhr = () => {
        xhr.abort();
      };
      signal.addEventListener('abort', abortXhr);
      xhr.onreadystatechange = () => {
        // DONE (success or failure)
        if (xhr.readyState === 4) {
          signal.removeEventListener('abort', abortXhr);
        }
      };
    }

    // $FlowFixMe[prop-missing] The body before `Request` has converted it.
    const body = request._bodyInit;
    xhr.send(body === undefined ? null : body);
  });
}

fetch.polyfill = true;
