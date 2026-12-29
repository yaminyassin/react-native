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

import type Blob from '../Blob';
import type {BlobData} from '../BlobTypes';

import * as Fantom from '@react-native/fantom';

const BlobManager = require('../BlobManager').default;
const BlobRegistry = require('../BlobRegistry');

describe('BlobRegistry', () => {
  describe('register', () => {
    it('does not throw error', () => {
      expect(() => BlobRegistry.register('id1')).not.toThrow();
    });

    it('registers new id', () => {
      BlobRegistry.register('id2');
      expect(BlobRegistry.has('id2')).toBeTruthy();
    });
  });

  describe('unregister', () => {
    it('does not throw error', () => {
      expect(() => BlobRegistry.unregister('id3')).not.toThrow();
    });

    it('remove registered id', () => {
      BlobRegistry.register('id4');
      BlobRegistry.unregister('id4');
      expect(BlobRegistry.has('id4')).toBeFalsy();
    });
  });

  describe('collector lifetime', () => {
    const originalProvider = global.__blobCollectorProvider;

    beforeEach(() => {
      global.__blobCollectorProvider = () => ({});
    });

    afterEach(() => {
      global.__blobCollectorProvider = originalProvider;
    });

    function createBlob(blobId: string) {
      return BlobManager.createFromOptions({blobId, offset: 0, size: 8});
    }

    it('forgets abandoned descriptors after their collector dies', () => {
      Fantom.runTask(() => {
        createBlob('abandoned');
        expect(BlobRegistry.has('abandoned')).toBe(1);
      });

      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('abandoned')).toBe(false);
    });

    it('falls back to explicit counts without a provider', () => {
      global.__blobCollectorProvider = null;
      Fantom.runTask(() => {
        createBlob('manual');
      });

      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('manual')).toBe(1);
      BlobRegistry.unregister('manual');
    });

    it('keeps the count while a slice shares the collector', () => {
      let slice: ?Blob;
      Fantom.runTask(() => {
        slice = createBlob('sliced').slice(1);
      });
      Fantom.runTask(() => global.gc());

      expect(BlobRegistry.has('sliced')).toBe(2);
      BlobRegistry.unregister('sliced');
      expect(BlobRegistry.has('sliced')).toBe(1);
      Fantom.runTask(() => {
        expect(slice?.size).toBe(7);
        slice = null;
      });
      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('sliced')).toBe(false);
    });

    it('tracks data shared by multiple wrappers until the last one dies', () => {
      let data: ?BlobData;
      Fantom.runTask(() => {
        data = createBlob('alias').data;
      });
      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('alias')).toBe(1);

      Fantom.runTask(() => {
        if (data != null) {
          BlobManager.createFromOptions(data);
        }
      });
      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('alias')).toBe(2);

      data = null;
      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('alias')).toBe(false);
    });

    it('keeps unrelated collectors for the same ID on manual counts', () => {
      let second: ?Blob;
      Fantom.runTask(() => {
        createBlob('other');
        second = createBlob('other');
      });
      Fantom.runTask(() => global.gc());

      expect(BlobRegistry.has('other')).toBe(2);
      Fantom.runTask(() => {
        expect(second?.size).toBe(8);
        second = null;
      });
      Fantom.runTask(() => global.gc());
      expect(BlobRegistry.has('other')).toBe(2);
      BlobRegistry.unregister('other');
      BlobRegistry.unregister('other');
    });

    it('protects a reused ID when the old collector dies', () => {
      let next: ?Blob;
      Fantom.runTask(() => {
        createBlob('reuse');
        BlobRegistry.unregister('reuse');
        next = createBlob('reuse');
      });
      Fantom.runTask(() => global.gc());

      expect(BlobRegistry.has('reuse')).toBe(1);
      expect(next?.size).toBe(8);
    });
  });

  describe('has', () => {
    it('returns true for registered id', () => {
      BlobRegistry.register('id5');
      expect(BlobRegistry.has('id5')).toBeTruthy();
    });

    it('returns false for unregistered id', () => {
      expect(BlobRegistry.has('id6')).toBeFalsy();
    });
  });
});
