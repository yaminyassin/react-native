/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <gtest/gtest.h>
#include <react/utils/SimpleThreadSafeCache.h>

#include <memory>
#include <string>
#include <thread>
#include <vector>

namespace facebook::react {

// Strings with one character have no weight.
struct StringWeight {
  static constexpr size_t maxWeight = 10;

  size_t operator()(const std::string& key) const {
    return key.size() > 1 ? key.size() : 0;
  }
};

TEST(EvictingCacheMapTest, BasicInsertAndGet) {
  SimpleThreadSafeCache<int, std::string, 3> cache;
  EXPECT_EQ(cache.get(1), ""); // Default constructed value is returned
  EXPECT_EQ(cache.get(2), ""); // Default constructed value is returned
  EXPECT_EQ(cache.get(3), ""); // Default constructed value is returned

  cache.get(1, []() { return std::string("one"); });
  cache.get(2, []() { return std::string("two"); });
  cache.get(3, []() { return std::string("three"); });
  EXPECT_EQ(cache.get(1), "one");
  EXPECT_EQ(cache.get(2), "two");
  EXPECT_EQ(cache.get(3), "three");
}

TEST(EvictingCacheMapTest, Eviction) {
  SimpleThreadSafeCache<int, std::string, 2> cache;
  cache.get(1, []() { return std::string("one"); });
  cache.get(2, []() { return std::string("two"); });
  cache.get(3, []() { return std::string("three"); }); // should evict key 1

  EXPECT_EQ(
      cache.get(1),
      ""); // key 1 should be evicted and default constructed value is returned
  EXPECT_EQ(cache.get(2), "two");
  EXPECT_EQ(cache.get(3), "three");
}

TEST(EvictingCacheMapTest, GetMovesEntryToFront) {
  SimpleThreadSafeCache<std::string, int, 2> cache;
  cache.get("a", []() { return 1; });
  cache.get("b", []() { return 2; });
  EXPECT_EQ(cache.get("a"), 1);
  cache.get("c", []() { return 3; }); // should evict "b"
  EXPECT_EQ(cache.get("a", []() { return -1; }), 1);
  cache.get("d", []() { return 4; }); // should evict "c"

  EXPECT_EQ(cache.get("a"), 1);
  EXPECT_EQ(cache.get("b"), 0);
  EXPECT_EQ(cache.get("c"), 0);
  EXPECT_EQ(cache.get("d"), 4);
}

TEST(EvictingCacheMapTest, StoresEachKeyOnce) {
  // The use count of a shared pointer tells how many copies of it exist.
  const auto first = std::make_shared<int>(1);
  const auto second = std::make_shared<int>(2);
  SimpleThreadSafeCache<std::shared_ptr<int>, int, 1> cache;

  cache.get(first, []() { return 1; });
  EXPECT_EQ(first.use_count(), 2);
  cache.get(first, []() { return -1; });
  EXPECT_EQ(first.use_count(), 2);

  cache.get(second, []() { return 2; }); // should evict `first`
  EXPECT_EQ(first.use_count(), 1);
  EXPECT_EQ(second.use_count(), 2);
}

TEST(EvictingCacheMapTest, EvictsLeastRecentlyUsedEntriesAboveMaxWeight) {
  SimpleThreadSafeCache<std::string, int, 100, StringWeight> cache;
  cache.get("aaaa", []() { return 1; });
  cache.get("bbb", []() { return 2; });
  cache.get("ccc", []() { return 3; }); // 10 characters fit
  EXPECT_EQ(cache.get("aaaa"), 1);
  cache.get("dddd", []() { return 4; }); // should evict "bbb" and "ccc"

  EXPECT_EQ(cache.get("aaaa"), 1);
  EXPECT_EQ(cache.get("bbb"), 0);
  EXPECT_EQ(cache.get("ccc"), 0);
  EXPECT_EQ(cache.get("dddd"), 4);
}

TEST(EvictingCacheMapTest, KeepsEntriesWithoutWeightAboveMaxWeight) {
  SimpleThreadSafeCache<std::string, int, 100, StringWeight> cache;
  cache.get("a", []() { return 1; });
  cache.get("bbbbbb", []() { return 2; });
  cache.get("c", []() { return 3; });
  cache.get("dddddd", []() { return 4; }); // should evict "bbbbbb"

  EXPECT_EQ(cache.get("a"), 1);
  EXPECT_EQ(cache.get("bbbbbb"), 0);
  EXPECT_EQ(cache.get("c"), 3);
  EXPECT_EQ(cache.get("dddddd"), 4);
}

TEST(EvictingCacheMapTest, KeepsNewestEntryAboveMaxWeight) {
  SimpleThreadSafeCache<std::string, int, 100, StringWeight> cache;
  cache.get("aa", []() { return 1; });
  cache.get("longer than the limit", []() { return 2; });
  EXPECT_EQ(cache.get("aa"), 0);
  EXPECT_EQ(cache.get("longer than the limit"), 2);

  // The next entries have the whole limit for themselves.
  cache.get("bbbbb", []() { return 3; });
  cache.get("ccccc", []() { return 4; });
  EXPECT_EQ(cache.get("longer than the limit"), 0);
  EXPECT_EQ(cache.get("bbbbb"), 3);
  EXPECT_EQ(cache.get("ccccc"), 4);
}

TEST(EvictingCacheMapTest, LimitsNumberOfEntriesBelowMaxWeight) {
  SimpleThreadSafeCache<std::string, int, 2, StringWeight> cache;
  cache.get("aa", []() { return 1; });
  cache.get("b", []() { return 2; });
  cache.get("cc", []() { return 3; }); // should evict "aa"
  EXPECT_EQ(cache.get("aa"), 0);
  EXPECT_EQ(cache.get("b"), 2);
  EXPECT_EQ(cache.get("cc"), 3);

  // The weight of "aa" is free again.
  cache.get("dddddddd", []() { return 4; }); // should evict "b"
  EXPECT_EQ(cache.get("b"), 0);
  EXPECT_EQ(cache.get("cc"), 3);
  EXPECT_EQ(cache.get("dddddddd"), 4);
}

TEST(EvictingCacheMapTest, KeyAndValueOutliveEviction) {
  SimpleThreadSafeCache<std::string, std::string, 1> cache;
  const auto [key, value] =
      cache.getWithKey("a", []() { return std::string("one"); });
  EXPECT_EQ(cache.getWithKey("a", []() { return std::string(); }).first, key);
  cache.get("b", []() { return std::string("two"); }); // should evict "a"

  EXPECT_EQ(cache.get("a"), "");
  EXPECT_EQ(*key, "a");
  EXPECT_EQ(*value, "one");
}

TEST(EvictingCacheMapTest, CanBeUsedFromSeveralThreads) {
  SimpleThreadSafeCache<std::string, std::string, 4> cache;
  std::vector<std::thread> threads;
  for (int t = 0; t < 4; t++) {
    threads.emplace_back([&cache, t]() {
      for (int i = 0; i < 5000; i++) {
        const auto name = std::to_string((i * (t + 1)) % 7);
        const auto generator = [&]() { return "value " + name; };
        EXPECT_EQ(cache.get(name, generator), "value " + name);
        const auto [key, value] = cache.getWithKey(name, generator);
        EXPECT_EQ(*key, name);
        EXPECT_EQ(*value, "value " + name);
      }
    });
  }
  for (auto& thread : threads) {
    thread.join();
  }
}

} // namespace facebook::react
