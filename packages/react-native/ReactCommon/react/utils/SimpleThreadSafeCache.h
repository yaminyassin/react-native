/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <concepts>
#include <iterator>
#include <limits>
#include <list>
#include <memory>
#include <mutex>
#include <unordered_map>

namespace facebook::react {

template <typename GeneratorT, typename ValueT>
concept CacheGeneratorFunction = std::invocable<GeneratorT> && std::same_as<std::invoke_result_t<GeneratorT>, ValueT>;

/*
 * For a cache that only limits the number of its entries.
 */
struct UnlimitedCacheWeight {
  static constexpr size_t maxWeight = std::numeric_limits<size_t>::max();

  size_t operator()(const auto & /*key*/) const
  {
    return 0;
  }
};

/*
 * Simple thread-safe LRU cache.
 *
 * Evicts an entry when there are more than `maxSize` of them. Also evicts entries
 * with a weight when all keys together weigh more than `WeightT::maxWeight`, but
 * never the newest entry.
 *
 * TODO T228961279: The maxSize template parameter should be removed, since it
 * may be overriden by the constructor.
 */
template <typename KeyT, typename ValueT, int maxSize, typename WeightT = UnlimitedCacheWeight>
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
    size_t weight;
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

    auto entry = std::make_shared<const Entry>(Entry{.key = key, .value = generator(), .weight = WeightT{}(key)});
    // Add new entry to front of list and map
    list_.push_front(entry);
    map_.emplace(&entry->key, list_.begin());
    weight_ += entry->weight;
    if (list_.size() > maxSize_) {
      // Evict least recently used item (back of list)
      evict(std::prev(list_.end()));
    }
    // Evict least recently used items with a weight, but not the new entry
    for (auto it = list_.end(); weight_ > WeightT::maxWeight && it != std::next(list_.begin());) {
      if ((*--it)->weight > 0) {
        it = evict(it);
      }
    }
    return entry;
  }

  iterator evict(iterator it) const
  {
    weight_ -= (*it)->weight;
    map_.erase(&(*it)->key);
    return list_.erase(it);
  }

  size_t maxSize_;
  mutable size_t weight_{0};
  mutable std::mutex mutex_;
  mutable std::list<std::shared_ptr<const Entry>> list_;
  mutable std::unordered_map<const KeyT *, iterator, KeyHash, KeyEqual> map_;
};

} // namespace facebook::react
