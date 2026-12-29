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

import type {BlobData} from '../../Blob/BlobTypes';

import {DeviceEventEmitter} from 'react-native';

const WebSocket = require('../WebSocket').default;

describe('WebSocket', function () {
  it('should have connection lifecycle constants defined on the class', () => {
    expect(WebSocket.CONNECTING).toEqual(0);
  });

  it('should have connection lifecycle constants defined on the instance', () => {
    expect(new WebSocket('wss://echo.websocket.org').CONNECTING).toEqual(0);
  });

  it('should ignore a queued open event after close() while connecting', () => {
    const socket = new WebSocket('wss://echo.websocket.org');
    // $FlowFixMe[prop-missing]
    const id = socket._socketId;
    const events: Array<string> = [];
    socket.onopen = () => {
      events.push('open');
    };
    socket.onclose = () => {
      events.push('close');
    };

    socket.close();
    DeviceEventEmitter.emit('websocketOpen', {id, protocol: ''});
    expect(socket.readyState).toEqual(WebSocket.CLOSING);
    expect(events).toEqual([]);

    DeviceEventEmitter.emit('websocketClosed', {id, code: 1000, reason: ''});
    expect(socket.readyState).toEqual(WebSocket.CLOSED);
    expect(events).toEqual(['close']);
  });

  it('should not dispatch message events after close() is called', () => {
    const socket = new WebSocket('wss://echo.websocket.org');
    // $FlowFixMe[prop-missing]
    const id = socket._socketId;
    const messages: Array<unknown> = [];
    socket.onmessage = event => {
      // $FlowFixMe[prop-missing]
      messages.push(event.data);
    };

    DeviceEventEmitter.emit('websocketOpen', {id, protocol: ''});
    DeviceEventEmitter.emit('websocketMessage', {type: 'text', id, data: 'a'});

    socket.close();
    DeviceEventEmitter.emit('websocketMessage', {type: 'text', id, data: 'b'});

    expect(socket.readyState).toEqual(WebSocket.CLOSING);
    expect(messages).toEqual(['a']);
  });

  describe('blob messages', () => {
    const BlobManager = require('../../Blob/BlobManager').default;
    const BlobRegistry = require('../../Blob/BlobRegistry');
    const data: BlobData = {blobId: 'socket-blob', offset: 0, size: 12};
    let socket: WebSocket;
    let id: number;

    beforeEach(() => {
      // Fantom receives device events without a native blob store.
      jest.replaceProperty(BlobManager, 'isAvailable', true);
      jest
        .spyOn(BlobManager, 'release')
        .mockImplementation(BlobRegistry.unregister);
      socket = new WebSocket('wss://echo.websocket.org');
      // $FlowFixMe[prop-missing]
      id = socket._socketId;
      DeviceEventEmitter.emit('websocketOpen', {id, protocol: ''});
    });

    afterEach(() => {
      DeviceEventEmitter.emit('websocketClosed', {id, code: 1000, reason: ''});
      while (BlobRegistry.has(data.blobId)) {
        BlobRegistry.unregister(data.blobId);
      }
      jest.restoreAllMocks();
    });

    it('leaves a delivered blob registered after close()', () => {
      const onMessage = jest.fn();
      socket.onmessage = onMessage;
      DeviceEventEmitter.emit('websocketMessage', {id, type: 'blob', data});
      socket.close();

      expect(onMessage).toHaveBeenCalledTimes(1);
      expect(BlobManager.release).not.toHaveBeenCalled();
      expect(BlobRegistry.has(data.blobId)).toBe(1);
    });

    it('ignores a queued blob for another socket', () => {
      socket.close();
      DeviceEventEmitter.emit('websocketMessage', {
        id: id + 1,
        type: 'blob',
        data,
      });
      expect(BlobManager.release).not.toHaveBeenCalled();
    });

    it('preserves a queued blob that another listener already holds', () => {
      socket.close();
      const blob = BlobManager.createFromOptions(data);
      DeviceEventEmitter.emit('websocketMessage', {id, type: 'blob', data});

      expect(BlobManager.release).not.toHaveBeenCalled();
      expect(BlobRegistry.has(data.blobId)).toBe(1);
      blob.close();
    });

    it('ignores a queued blob if the native blob module is unavailable', () => {
      jest.replaceProperty(BlobManager, 'isAvailable', false);
      socket.close();
      DeviceEventEmitter.emit('websocketMessage', {id, type: 'blob', data});

      expect(BlobManager.release).not.toHaveBeenCalled();
    });

    it('releases a discarded blob after close() without delivering it', () => {
      const onMessage = jest.fn();
      const create = jest.spyOn(BlobManager, 'createFromOptions');
      socket.onmessage = onMessage;
      socket.close();
      DeviceEventEmitter.emit('websocketMessage', {
        id,
        type: 'text',
        data: 'a',
      });
      DeviceEventEmitter.emit('websocketMessage', {
        id,
        type: 'binary',
        data: 'YQ==',
      });
      DeviceEventEmitter.emit('websocketMessage', {id, type: 'blob', data});

      expect(onMessage).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(BlobManager.release).toHaveBeenCalledTimes(1);
      expect(BlobManager.release).toHaveBeenCalledWith(data.blobId);
      expect(BlobRegistry.has(data.blobId)).toBe(false);
    });
  });
});
