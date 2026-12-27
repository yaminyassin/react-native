/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <react/fabric/AndroidEventBeat.h>

#include <fbjni/fbjni.h>
#include <gtest/gtest.h>
#include <hermes/hermes.h>
#include <react/featureflags/ReactNativeFeatureFlags.h>
#include <react/featureflags/ReactNativeFeatureFlagsDefaults.h>
#include <react/renderer/runtimescheduler/RuntimeScheduler.h>

#include <memory>
#include <queue>
#include <string>
#include <vector>

namespace facebook::react {

class EventBeatTestAccess : public EventBeat {
 public:
  using EventBeat::EventBeat;

  static void markRequested(EventBeat& eventBeat) {
    eventBeat.*requestedMember() = true;
  }

 private:
  static std::atomic<bool> EventBeat::* requestedMember() {
    return &EventBeatTestAccess::isEventBeatRequested_;
  }
};

class AndroidEventBeatTestFeatureFlags
    : public ReactNativeFeatureFlagsDefaults {
 public:
  bool enableBridgelessArchitecture() override {
    return false;
  }
};

class AndroidEventBeatTest : public ::testing::Test {
 protected:
  void SetUp() override {
    ReactNativeFeatureFlags::dangerouslyReset();
    ReactNativeFeatureFlags::override(
        std::make_unique<AndroidEventBeatTestFeatureFlags>());

    runtime_ = facebook::hermes::makeHermesRuntime();
    runtimeScheduler_ = std::make_unique<RuntimeScheduler>(
        [this](std::function<void(jsi::Runtime & runtime)>&& callback) {
          callback(*runtime_);
        });
  }

  void TearDown() override {
    runtimeScheduler_.reset();
    runtime_.reset();
    ReactNativeFeatureFlags::dangerouslyReset();
  }

  std::unique_ptr<AndroidEventBeat> makeEventBeat(
      std::shared_ptr<const void> owner) {
    auto ownerBox = std::make_shared<EventBeat::OwnerBox>();
    ownerBox->owner = owner;
    return std::make_unique<AndroidEventBeat>(
        std::move(ownerBox),
        &eventBeatManager_,
        *runtimeScheduler_,
        jni::global_ref<jobject>{});
  }

  EventBeatManager eventBeatManager_;
  std::unique_ptr<facebook::hermes::HermesRuntime> runtime_;
  std::unique_ptr<RuntimeScheduler> runtimeScheduler_;
};

TEST_F(AndroidEventBeatTest, testTickRunsCallbackForPendingBeat) {
  auto owner = std::make_shared<int>(1);
  auto eventBeat = makeEventBeat(owner);
  std::vector<std::string> calls;

  eventBeat->unstable_setInduceCallback(
      [&calls]() { calls.push_back("induce"); });
  eventBeat->setBeatCallback([&](jsi::Runtime& runtime) {
    EXPECT_EQ(&runtime, runtime_.get());
    calls.push_back("beat");
  });

  EventBeatTestAccess::markRequested(*eventBeat);
  eventBeat->tick();

  EXPECT_EQ(calls, (std::vector<std::string>{"induce", "beat"}));
}

TEST_F(AndroidEventBeatTest, testTickConsumesOnlyOnePendingBeat) {
  auto owner = std::make_shared<int>(1);
  auto eventBeat = makeEventBeat(owner);
  int beatCallbackCount = 0;
  int induceCallbackCount = 0;

  eventBeat->unstable_setInduceCallback(
      [&induceCallbackCount]() { ++induceCallbackCount; });
  eventBeat->setBeatCallback(
      [&beatCallbackCount](jsi::Runtime& /*runtime*/) { ++beatCallbackCount; });

  EventBeatTestAccess::markRequested(*eventBeat);
  eventBeat->tick();
  eventBeat->tick();

  EXPECT_EQ(induceCallbackCount, 1);
  EXPECT_EQ(beatCallbackCount, 1);
}

TEST_F(AndroidEventBeatTest, testTickDoesNotRunBeatCallbackAfterOwnerExpires) {
  auto owner = std::make_shared<int>(1);
  auto eventBeat = makeEventBeat(owner);
  int induceCallbackCount = 0;
  int beatCallbackCount = 0;

  eventBeat->unstable_setInduceCallback(
      [&induceCallbackCount]() { ++induceCallbackCount; });
  eventBeat->setBeatCallback(
      [&beatCallbackCount](jsi::Runtime& /*runtime*/) { ++beatCallbackCount; });

  EventBeatTestAccess::markRequested(*eventBeat);
  owner.reset();
  eventBeat->tick();

  EXPECT_EQ(induceCallbackCount, 1);
  EXPECT_EQ(beatCallbackCount, 0);
}

class AndroidEarlyEventBeatTestFeatureFlags
    : public ReactNativeFeatureFlagsDefaults {
 public:
  explicit AndroidEarlyEventBeatTestFeatureFlags(bool isEnabled)
      : isEnabled_(isEnabled) {}

  bool enableBridgelessArchitecture() override {
    return true;
  }

  bool enableImmediateLayoutEventBeatAndroid() override {
    return isEnabled_;
  }

 private:
  bool isEnabled_;
};

/*
 * Works without Java: the test says what is mounted.
 */
class TestAndroidEventBeat : public AndroidEventBeat {
 public:
  using AndroidEventBeat::AndroidEventBeat;

  void request() const override {
    // Java already calls `tick` for the next frame.
    isEventBeatRequested_ = true;
    AndroidEventBeat::request();
  }

  void didMount() {
    isMounted = true;
    scheduleEarlyBeat();
  }

  bool isMounted{true};
  bool canMount{true};
  bool isJSThread{true};
  bool isMounting{false};

 protected:
  bool mountBeforeEvents(bool isFrame) const override {
    return canMount ? isMounted : isFrame;
  }

  bool isOnJSThread() const override {
    return isJSThread;
  }

  bool isMountingBeforeFrame() const override {
    return isMounting;
  }
};

class AndroidEarlyEventBeatTest : public ::testing::Test {
 protected:
  void SetUp() override {
    setUpWithFeature(true);
  }

  void setUpWithFeature(bool isEnabled) {
    TearDown();
    ReactNativeFeatureFlags::override(
        std::make_unique<AndroidEarlyEventBeatTestFeatureFlags>(isEnabled));

    runtime_ = facebook::hermes::makeHermesRuntime();
    runtimeScheduler_ = std::make_unique<RuntimeScheduler>(
        [this](std::function<void(jsi::Runtime & runtime)>&& callback) {
          jsThread_.push(std::move(callback));
        },
        [this]() {
          // Never the same time twice, so that tasks stay in order.
          return now_ += HighResDuration::fromNanoseconds(1);
        });

    owner_ = std::make_shared<int>(1);
    auto ownerBox = std::make_shared<EventBeat::OwnerBox>();
    ownerBox->owner = owner_;
    eventBeat_ = std::make_unique<TestAndroidEventBeat>(
        std::move(ownerBox),
        &eventBeatManager_,
        *runtimeScheduler_,
        jni::global_ref<jobject>{});
    eventBeat_->setBeatCallback(
        [this](jsi::Runtime& /*runtime*/) { log_.push_back("events"); });
  }

  void TearDown() override {
    eventBeat_.reset();
    runtimeScheduler_.reset();
    runtime_.reset();
    ReactNativeFeatureFlags::dangerouslyReset();
  }

  /*
   * JavaScript commits something that has events and an effect. The effect asks
   * for a render.
   */
  void commit(const std::string& name, bool hasMountItems = true) {
    runtimeScheduler_->scheduleTask(
        SchedulerPriority::NormalPriority,
        [this, name, hasMountItems](jsi::Runtime& /*runtime*/) {
          log_.push_back(name);
          runtimeScheduler_->scheduleTask(
              SchedulerPriority::NormalPriority,
              [this, name](jsi::Runtime& /*runtime*/) {
                log_.push_back("effect of " + name);
                runtimeScheduler_->scheduleTask(
                    SchedulerPriority::NormalPriority,
                    [this](jsi::Runtime& /*runtime*/) {
                      log_.push_back("render");
                    });
              });
          eventBeat_->isMounted = !hasMountItems;
          eventBeat_->request();
        });
  }

  void touch() {
    eventBeat_->isJSThread = false;
    eventBeat_->request();
    eventBeat_->isJSThread = true;
  }

  /*
   * An image that Java mounts before the frame starts to load.
   */
  void loadStart() {
    eventBeat_->isMounting = true;
    touch();
    eventBeat_->isMounting = false;
  }

  void waitMilliseconds(int64_t duration) {
    now_ += HighResDuration::fromMilliseconds(duration);
  }

  std::vector<std::string> runJSThread() {
    log_.clear();
    while (!jsThread_.empty()) {
      auto callback = std::move(jsThread_.front());
      jsThread_.pop();
      callback(*runtime_);
    }
    return log_;
  }

  using Log = std::vector<std::string>;

  EventBeatManager eventBeatManager_;
  std::queue<std::function<void(jsi::Runtime&)>> jsThread_;
  std::unique_ptr<facebook::hermes::HermesRuntime> runtime_;
  std::unique_ptr<RuntimeScheduler> runtimeScheduler_;
  HighResTimeStamp now_;
  std::shared_ptr<int> owner_;
  std::unique_ptr<TestAndroidEventBeat> eventBeat_;
  Log log_;
};

TEST_F(AndroidEarlyEventBeatTest, commitEventsAreSentAfterEffectsAndMount) {
  commit("commit");
  EXPECT_EQ(runJSThread(), (Log{"commit", "effect of commit", "render"}));

  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{"events"}));

  // They are not sent a second time.
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{}));
}

TEST_F(AndroidEarlyEventBeatTest, commitWithoutMountItemsWaitsOnlyForEffects) {
  commit("commit", /* hasMountItems */ false);

  EXPECT_EQ(
      runJSThread(), (Log{"commit", "effect of commit", "render", "events"}));
}

TEST_F(AndroidEarlyEventBeatTest, commitDuringTheMountIsMountedAsWell) {
  commit("first");
  runJSThread();

  eventBeat_->didMount();
  commit("second");
  EXPECT_EQ(runJSThread(), (Log{"second", "effect of second", "render"}));

  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, eventsOfOtherThreadsWaitForTheFrame) {
  touch();
  EXPECT_EQ(runJSThread(), (Log{}));

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, commitEventsStayBehindWaitingTouches) {
  touch();
  commit("commit");
  runJSThread();
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{}));

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));

  // The next commit does not have to wait.
  commit("commit");
  runJSThread();
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, touchDuringTheMountKeepsItsFrame) {
  commit("commit");
  runJSThread();

  touch();
  loadStart();
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{}));

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, eventsOfTheMountGoWithTheCommit) {
  commit("commit");
  runJSThread();

  loadStart();
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, frameThatMissedTheMountLeavesTheEvents) {
  commit("commit");
  runJSThread();

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{}));

  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, frameLeavesTheEventsOnlyOnce) {
  commit("commit");
  runJSThread();

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{}));

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));

  // The same goes for the next commit.
  commit("commit");
  runJSThread();
  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{}));
}

TEST_F(AndroidEarlyEventBeatTest, frameDoesNotHoldBackOtherEvents) {
  commit("commit");
  touch();
  runJSThread();

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, frameSendsTheEventsIfJavaCannotMount) {
  eventBeat_->canMount = false;
  commit("commit");
  EXPECT_EQ(runJSThread(), (Log{"commit", "effect of commit", "render"}));

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, endlessLayoutLoopWaitsForFrames) {
  for (int i = 0; i < 10; i++) {
    commit("commit");
    runJSThread();
    eventBeat_->didMount();
    EXPECT_EQ(runJSThread(), (Log{"events"}));
  }

  // From now on there is one round per frame, even if frames take long.
  for (int i = 0; i < 20; i++) {
    commit("commit");
    runJSThread();
    eventBeat_->didMount();
    EXPECT_EQ(runJSThread(), (Log{}));

    waitMilliseconds(100);
    if (i % 2 == 0) {
      touch();
    }
    eventBeat_->tick();
    EXPECT_EQ(runJSThread(), (Log{"events"}));
  }

  // A frame that missed the mount leaves the events to the next one, as always.
  commit("commit");
  runJSThread();
  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{}));
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{}));
  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));

  // The loop has ended, other events don't matter.
  waitMilliseconds(100);
  touch();
  eventBeat_->tick();
  runJSThread();
  commit("commit");
  runJSThread();
  eventBeat_->didMount();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

TEST_F(AndroidEarlyEventBeatTest, synchronousRequestStaysWithTheFrame) {
  eventBeat_->request();
  eventBeat_->isJSThread = false;
  eventBeat_->isMounting = true;
  eventBeat_->requestSynchronous();

  EXPECT_EQ(runJSThread(), (Log{}));
}

TEST_F(AndroidEarlyEventBeatTest, nothingIsSentAfterOwnerExpires) {
  eventBeat_->request();
  owner_.reset();

  EXPECT_EQ(runJSThread(), (Log{}));
}

TEST_F(AndroidEarlyEventBeatTest, commitEventsWaitForTheFrameIfDisabled) {
  setUpWithFeature(false);

  commit("commit");
  EXPECT_EQ(runJSThread(), (Log{"commit", "effect of commit", "render"}));

  eventBeat_->tick();
  EXPECT_EQ(runJSThread(), (Log{"events"}));
}

} // namespace facebook::react
