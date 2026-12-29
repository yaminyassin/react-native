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

// `XMLHttpRequest` is set up as a global by the default environment (via
// `setUpXHR`), so these tests use the public global rather than importing the
// internal module. Fantom's HTTP client stub does not deliver responses, so
// they cover the synchronous XMLHttpRequest lifecycle and validation logic
// rather than response/progress/load/error events.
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

  describe('blob responses', () => {
    const BlobImpl = require('../../Blob/Blob').default;
    const BlobManager = require('../../Blob/BlobManager').default;
    const BlobRegistry = require('../../Blob/BlobRegistry');
    const RCTDeviceEventEmitter =
      require('../../EventEmitter/RCTDeviceEventEmitter').default;
    const RCTNetworking = require('../RCTNetworking').default;
    const XMLHttpRequestImpl = require('../XMLHttpRequest').default;

    const originalProvider = global.__blobCollectorProvider;
    const data = Object.freeze({blobId: 'xhr-blob', offset: 0, size: 12});
    const collector = {};
    const provider = jest.fn(() => collector);
    let xhr: XMLHttpRequestImpl;

    function receive(response: unknown, requestId: number = 1): void {
      RCTDeviceEventEmitter.emit('didReceiveNetworkData', [
        requestId,
        response,
      ]);
    }

    function complete(requestId: number = 1): void {
      RCTDeviceEventEmitter.emit('didCompleteNetworkResponse', [
        requestId,
        '',
        false,
      ]);
    }

    function readBlob(): BlobImpl {
      const blob = xhr.response;
      if (!(blob instanceof BlobImpl)) {
        throw new Error('Expected a Blob');
      }
      return blob;
    }

    beforeEach(() => {
      // Fantom has no native Blob module or HTTP responses. Send the real
      // networking events and stand in only for the native operations.
      jest.replaceProperty(BlobManager, 'isAvailable', true);
      let nextRequestId = 1;
      jest.spyOn(RCTNetworking, 'sendRequest').mockImplementation((...args) => {
        args[8](nextRequestId++);
      });
      jest.spyOn(RCTNetworking, 'abortRequest').mockImplementation(() => {});
      jest
        .spyOn(BlobManager, 'release')
        .mockImplementation(BlobRegistry.unregister);
      global.__blobCollectorProvider = provider;
      xhr = new XMLHttpRequestImpl();
      xhr.open('GET', 'https://example.com/data');
      xhr.responseType = 'blob';
      xhr.send();
    });

    afterEach(() => {
      xhr?.abort();
      XMLHttpRequestImpl.__setInterceptor_DO_NOT_USE(null);
      global.__blobCollectorProvider = originalProvider;
      provider.mockClear();
      jest.restoreAllMocks();
      while (BlobRegistry.has(data.blobId)) {
        BlobRegistry.unregister(data.blobId);
      }
    });

    it('tracks an unread response before LOADING without registering a Blob', () => {
      receive(data, 2);
      expect(provider).not.toHaveBeenCalled();
      let callsAtLoading = 0;
      xhr.onreadystatechange = () => {
        if (xhr.readyState === xhr.LOADING) {
          callsAtLoading = provider.mock.calls.length;
        }
      };
      receive(data);
      expect(xhr.response).toBe(null);
      complete();
      expect(BlobRegistry.has(data.blobId)).toBe(false);
      expect(callsAtLoading).toBe(1);
      expect(provider).toHaveBeenCalledWith(data.blobId);
    });

    it('keeps the original descriptor for interceptors and reuses the collector on repeat delivery', () => {
      const dataReceived = jest.fn();
      XMLHttpRequestImpl.__setInterceptor_DO_NOT_USE({
        requestSent: jest.fn(),
        responseReceived: jest.fn(),
        dataReceived,
        loadingFinished: jest.fn(),
        loadingFailed: jest.fn(),
      });
      receive(data);
      expect(dataReceived.mock.calls[0][1]).toBe(data);
      receive({...data, size: 8});
      complete();
      const blob = readBlob();
      expect(blob.size).toBe(8);
      expect(blob.data.__collector).toBe(collector);
      expect(provider).toHaveBeenCalledTimes(1);
      blob.close();
    });

    it('tracks replacement IDs separately and snapshots a descriptor with a null collector', () => {
      const replacement = {
        ...data,
        blobId: data.blobId as string,
        __collector: null,
      };
      receive({...data, blobId: 'old'});
      receive(replacement);
      replacement.blobId = 'changed';
      complete();
      expect(provider.mock.calls).toEqual([['old'], [data.blobId]]);
      expect(BlobRegistry.has('old')).toBe(false);
      const blob = readBlob();
      expect(blob.data.blobId).toBe(data.blobId);
      expect(blob.data.__collector).toBe(collector);
      blob.close();
    });

    it('accepts a supplied collector when the first delivery had none', () => {
      global.__blobCollectorProvider = undefined;
      receive(data);
      receive({...data, __collector: collector});
      complete();
      const blob = readBlob();
      expect(blob.data.__collector).toBe(collector);
      blob.close();
    });

    it('can read a response without a native collector provider', () => {
      global.__blobCollectorProvider = undefined;
      receive(data);
      complete();
      const blob = readBlob();
      expect(blob.size).toBe(data.size);
      expect(blob.data.__collector).toBe(null);
      blob.close();
    });

    it('reports an invalid string response only when it is read', () => {
      receive('invalid');
      complete();
      expect(provider).not.toHaveBeenCalled();
      expect(() => xhr.response).toThrow(
        'Invalid response for blob - expecting object, was string: invalid',
      );
    });

    it('shares one collector with a delayed read and its slices', () => {
      receive(data);
      complete();
      expect(BlobRegistry.has(data.blobId)).toBe(false);
      const blob = readBlob();
      expect(xhr.response).toBe(blob);
      expect(blob.data.__collector).toBe(collector);
      const slice = blob.slice(-4);
      blob.close();
      expect(BlobRegistry.has(data.blobId)).toBe(1);
      expect(slice.data.__collector).toBe(collector);
      expect(slice.size).toBe(4);
      slice.close();
      expect(BlobRegistry.has(data.blobId)).toBe(false);
      expect(provider).toHaveBeenCalledTimes(1);
    });

    it('preserves a supplied collector when the request is reused after abort', () => {
      receive(data);
      xhr.abort();
      provider.mockClear();
      xhr.open('GET', 'https://example.com/other');
      xhr.responseType = 'blob';
      xhr.send();
      const existing = {};
      receive({...data, __collector: existing}, 2);
      complete(2);
      const blob = readBlob();
      expect(blob.data.__collector).toBe(existing);
      expect(provider).not.toHaveBeenCalled();
      blob.close();
    });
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
});
