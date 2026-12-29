/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 * @format
 */

import type {BlobCollector} from './BlobTypes';

type Entry = {
  id: string,
  count: number,
};

const owners: WeakMap<interface {}, Entry> = new WeakMap();
const registry: Map<string, Entry> = new Map();

// The native collector already releases the payload. Only discard the JS
// count, and only if the ID still belongs to this registration.
const collected =
  typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry((entry: Entry) => {
        if (registry.get(entry.id) === entry) {
          registry.delete(entry.id);
        }
      })
    : null;

export const register = (id: string, collector?: ?BlobCollector) => {
  const owner = typeof collector === 'object' ? collector : null;
  const entry = registry.get(id);
  if (entry != null && owner != null && owners.get(owner) === entry) {
    entry.count++;
    return;
  }

  // A second, unrelated collector for the same ID must fall back to manual
  // counting. Replacing the entry also invalidates the first callback.
  const next = {id, count: entry == null ? 1 : entry.count + 1};
  registry.set(id, next);
  if (entry == null && owner != null && collected != null) {
    owners.set(owner, next);
    collected.register(owner, next);
  }
};

export const unregister = (id: string) => {
  const entry = registry.get(id);
  if (entry != null && --entry.count === 0) {
    registry.delete(id);
  }
};

export const has = (id: string): number | boolean => {
  return registry.get(id)?.count || false;
};
