/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <concepts>
#include <list>
#include <memory>
#include <mutex>
#include <unordered_map>

namespace facebook::react {

template <typename GeneratorT, typename ValueT>
concept CacheGeneratorFunction = std::invocable<GeneratorT> && std::same_as<std::invoke_result_t<GeneratorT>, ValueT>;

/*
 * Simple thread-safe LRU cache.
 *
 * TODO T228961279: The maxSize template parameter should be removed, since it
 * may be overriden by the constructor.
 */
template <typename KeyT, typename ValueT, int maxSize>
class SimpleThreadSafeCache {
 public:
  SimpleThreadSafeCache() : maxSize_(maxSize) {}
  SimpleThreadSafeCache(unsigned long size) : maxSize_{size} {}

  /*
   * Returns a value from the map with a given key.
   * If the value wasn't found in the cache, constructs the value using given
   * generator function, stores it inside a cache and returns it.
   * Can be called from any thread.
   */
  ValueT get(const KeyT &key, CacheGeneratorFunction<ValueT> auto generator) const
  {
    return getEntry(key, std::move(generator))->value;
  }

  /*
   * Returns pointers to both the key and value from the map with a given key.
   * If the value wasn't found in the cache, constructs the value using given
   * generator function, stores it inside a cache and returns it.
   * The pointers stay valid when another thread evicts the entry.
   * Can be called from any thread.
   */
  std::pair<std::shared_ptr<const KeyT>, std::shared_ptr<const ValueT>> getWithKey(
      const KeyT &key,
      CacheGeneratorFunction<ValueT> auto generator) const
  {
    auto entry = getEntry(key, std::move(generator));
    return {
        std::shared_ptr<const KeyT>{entry, &entry->key},
        std::shared_ptr<const ValueT>{entry, &entry->value},
    };
  }

  /*
   * Returns a value from the map with a given key.
   * If the value wasn't found in the cache, returns empty optional.
   * Can be called from any thread.
   */
  std::optional<ValueT> get(const KeyT &key) const
  {
    std::lock_guard<std::mutex> lock(mutex_);

    if (auto it = map_.find(&key); it != map_.end()) {
      // Move accessed item to front of list
      list_.splice(list_.begin(), list_, it->second);
      return (*it->second)->value;
    }

    return ValueT{};
  }

 private:
  struct Entry {
    KeyT key;
    ValueT value;
  };

  // The map points at the keys in the entries, so that each key is stored once.
  struct KeyHash {
    size_t operator()(const KeyT *key) const
    {
      return std::hash<KeyT>{}(*key);
    }
  };
  struct KeyEqual {
    bool operator()(const KeyT *lhs, const KeyT *rhs) const
    {
      return *lhs == *rhs;
    }
  };

  using iterator = typename std::list<std::shared_ptr<const Entry>>::iterator;

  std::shared_ptr<const Entry> getEntry(const KeyT &key, CacheGeneratorFunction<ValueT> auto generator) const
  {
    std::lock_guard<std::mutex> lock(mutex_);

    if (auto it = map_.find(&key); it != map_.end()) {
      // Move accessed item to front of list
      list_.splice(list_.begin(), list_, it->second);
      return *it->second;
    }

    auto entry = std::make_shared<const Entry>(Entry{.key = key, .value = generator()});
    // Add new entry to front of list and map
    list_.push_front(entry);
    map_.emplace(&entry->key, list_.begin());
    if (list_.size() > maxSize_) {
      // Evict least recently used item (back of list)
      map_.erase(&list_.back()->key);
      list_.pop_back();
    }
    return entry;
  }

  size_t maxSize_;
  mutable std::mutex mutex_;
  mutable std::list<std::shared_ptr<const Entry>> list_;
  mutable std::unordered_map<const KeyT *, iterator, KeyHash, KeyEqual> map_;
};

} // namespace facebook::react
