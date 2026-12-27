/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "AnimationTestsBase.h"

#include <react/featureflags/ReactNativeFeatureFlags.h>
#include <react/featureflags/ReactNativeFeatureFlagsDefaults.h>
#include <react/renderer/animated/drivers/AnimationDriverUtils.h>
#include <react/renderer/components/scrollview/ScrollEvent.h>
#include <react/renderer/components/view/ViewShadowNode.h>
#include <react/renderer/core/DynamicEventPayload.h>
#include <react/renderer/element/ComponentBuilder.h>
#include <react/renderer/element/Element.h>
#include <react/renderer/element/testUtils.h>
#include <chrono>

namespace facebook::react {

namespace {

// Lets the test run the updates of an event and see their result.
class RecordingAnimationBackend : public UIManagerAnimationBackend {
 public:
  explicit RecordingAnimationBackend(
      std::function<void(const Callback&)> onPush)
      : onPush_(std::move(onPush)) {}

  void onAnimationFrame(AnimationTimestamp /*timestamp*/) override {}
  CallbackId start(const Callback& /*callback*/) override {
    return 0;
  }
  void stop(CallbackId /*callbackId*/) override {}
  void clearRegistry(SurfaceId /*surfaceId*/) override {}
  void clearRegistryOnSurfaceStop(SurfaceId /*surfaceId*/) override {}
  void trigger() override {}
  void pushAnimationMutations(const Callback& callback) override {
    onPush_(callback);
  }
  void registerJSInvoker(std::shared_ptr<CallInvoker> /*jsInvoker*/) override {}

 private:
  std::function<void(const Callback&)> onPush_;
};

class ViewCullingFeatureFlags : public ReactNativeFeatureFlagsDefaults {
 public:
  bool enableViewCulling() override {
    return true;
  }
};

} // namespace

// Every event updates the views, but while events keep coming, their values are
// committed to the shadow tree only from time to time. These tests check when.
// They run with and without the shared animation backend.
class EventCommitTests : public AnimationTestsBase,
                         public testing::WithParamInterface<bool> {
 protected:
  static constexpr SurfaceId kSurfaceId = 1;

  // A view whose opacity is the scroll offset of another view.
  struct ScrollLinkedView {
    Tag scrollView;
    Tag value;
    Tag view;
  };

  static bool useSharedBackend() {
    return GetParam();
  }

  void SetUp() override {
    now_ = frameTimeMs_;
    g_setNativeAnimatedNowTimestampFunction([]() {
      return std::chrono::steady_clock::time_point(
          std::chrono::microseconds(static_cast<int64_t>(now_ * 1000)));
    });
    if (useSharedBackend()) {
      nodesManager_ = std::make_shared<NativeAnimatedNodesManager>(backend_);
    } else {
      nodesManager_ = std::make_shared<NativeAnimatedNodesManager>(
          [this](Tag viewTag, const folly::dynamic& props) {
            mountedProps_[viewTag].update(props);
          },
          [this](const std::unordered_map<Tag, folly::dynamic>& updates) {
            commitCount_++;
            for (const auto& [viewTag, props] : updates) {
              committedProps_[viewTag] = props;
            }
          },
          nullptr);
    }
    // Marks this thread as the render thread.
    runFrame();
  }

  void TearDown() override {
    g_setNativeAnimatedNowTimestampFunction(&std::chrono::steady_clock::now);
    ReactNativeFeatureFlags::dangerouslyReset();
  }

  Tag addValue() {
    const auto tag = nextTag_++;
    nodesManager_->createAnimatedNode(
        tag, folly::dynamic::object("type", "value")("value", 0)("offset", 0));
    return tag;
  }

  Tag addViewWithOpacity(Tag value) {
    const auto styleTag = nextTag_++;
    nodesManager_->createAnimatedNode(
        styleTag,
        folly::dynamic::object("type", "style")(
            "style", folly::dynamic::object("opacity", value)));
    nodesManager_->connectAnimatedNodes(value, styleTag);
    const auto propsTag = nextTag_++;
    nodesManager_->createAnimatedNode(
        propsTag,
        folly::dynamic::object("type", "props")(
            "props", folly::dynamic::object("style", styleTag))(
            "rootTag", kSurfaceId));
    nodesManager_->connectAnimatedNodes(styleTag, propsTag);

    const auto viewTag = nextTag_++;
    mountedProps_[viewTag] = folly::dynamic::object("opacity", 0);
    committedProps_[viewTag] = folly::dynamic::object("opacity", 0);
    nodesManager_->connectAnimatedNodeToView(propsTag, viewTag);
    if (useSharedBackend()) {
      auto& shadowNode = shadowNodes_[viewTag];
      shadowNode = componentBuilder_.build(
          Element<ViewShadowNode>().surfaceId(kSurfaceId).tag(viewTag));
      nodesManager_->connectAnimatedNodeToShadowNodeFamily(
          propsTag,
          std::const_pointer_cast<ShadowNodeFamily>(
              shadowNode->getFamilyShared()));
    }
    return viewTag;
  }

  ScrollLinkedView addScrollLinkedView() {
    const auto scrollView = nextTag_++;
    const auto value = addValue();
    nodesManager_->addAnimatedEventToView(
        scrollView,
        "scroll",
        folly::dynamic::object("animatedValueTag", value)(
            "nativeEventPath", folly::dynamic::array("contentOffset", "y")));
    return {
        .scrollView = scrollView,
        .value = value,
        .view = addViewWithOpacity(value)};
  }

  void scrollTo(const ScrollLinkedView& linked, double offsetY) {
    // Events come a bit later than the frame before them.
    now_ = frameTimeMs_ + 4;
    ScrollEvent scrollEvent;
    scrollEvent.contentOffset = {.x = 0, .y = static_cast<Float>(offsetY)};
    (*nodesManager_->getEventEmitterListener())(
        linked.scrollView, "scroll", scrollEvent);
  }

  void runFrame(double intervalMs = SingleFrameIntervalMs) {
    frameTimeMs_ += intervalMs;
    now_ = frameTimeMs_;
    if (useSharedBackend()) {
      applyMutations(
          nodesManager_->pullAnimationMutations(AnimationTimestamp{now_}));
    } else {
      nodesManager_->onRender();
    }
  }

  void runFrames(int count) {
    for (auto frame = 0; frame < count; frame++) {
      runFrame();
    }
  }

  // Scrolls by 1 in each frame.
  void scrollForOneSecond(const ScrollLinkedView& linked) {
    for (auto frame = 0; frame < 60; frame++) {
      scrollTo(linked, ++offsetY_);
      EXPECT_EQ(mountedOpacity(linked.view), offsetY_);
      runFrame();
      // 100 ms are six frames.
      EXPECT_GE(committedOpacity(linked.view), offsetY_ - 7);
    }
  }

  // Like AnimationBackend: a commit contains all updates of the surface so far.
  void applyMutations(AnimationMutations&& mutations) {
    for (const auto& mutation : mutations.batch) {
      mountedProps_[mutation.tag].update(mutation.props.rawProps->toDynamic());
    }
    if (mutations.asyncFlushSurfaces.contains(kSurfaceId)) {
      commitCount_++;
      committedProps_ = mountedProps_;
    }
  }

  double mountedOpacity(Tag viewTag) {
    return mountedProps_[viewTag]["opacity"].asDouble();
  }

  double committedOpacity(Tag viewTag) {
    return committedProps_[viewTag]["opacity"].asDouble();
  }

  Tag nextTag_{1};
  // The current time in milliseconds.
  static inline double now_{0};
  double frameTimeMs_{1000};
  // How far the clock of the events is ahead of the clock of the frames.
  double eventClockOffsetMs_{0};
  double offsetY_{0};
  std::shared_ptr<RecordingAnimationBackend> backend_ =
      std::make_shared<RecordingAnimationBackend>(
          [this](const UIManagerAnimationBackend::Callback& callback) {
            applyMutations(
                callback(AnimationTimestamp{now_ + eventClockOffsetMs_}));
          });
  ComponentBuilder componentBuilder_{
      simpleComponentBuilder(std::make_shared<ContextContainer>())};
  std::unordered_map<Tag, std::shared_ptr<ViewShadowNode>> shadowNodes_;
  int commitCount_{0};
  std::unordered_map<Tag, folly::dynamic> mountedProps_;
  std::unordered_map<Tag, folly::dynamic> committedProps_;
};

TEST_P(EventCommitTests, firstEventIsCommittedInTheNextFrame) {
  const auto linked = addScrollLinkedView();

  scrollTo(linked, 1);
  EXPECT_EQ(mountedOpacity(linked.view), 1);
  EXPECT_EQ(commitCount_, 0);

  runFrame();
  EXPECT_EQ(committedOpacity(linked.view), 1);
  EXPECT_EQ(commitCount_, 1);

  runFrames(20);
  EXPECT_EQ(commitCount_, 1);
}

TEST_P(EventCommitTests, steadyEventsAreCommittedAboutEvery100Ms) {
  const auto linked = addScrollLinkedView();

  scrollForOneSecond(linked);
  EXPECT_GE(commitCount_, 9);
  EXPECT_LE(commitCount_, 11);
}

TEST_P(EventCommitTests, lastEventIsCommittedWhenEventsPause) {
  const auto linked = addScrollLinkedView();
  scrollForOneSecond(linked);
  // Without a pause, the next frame would not commit yet.
  for (auto event = 0; event < 2; event++) {
    scrollTo(linked, ++offsetY_);
    runFrame();
  }
  EXPECT_LT(committedOpacity(linked.view), offsetY_);

  runFrame();
  EXPECT_EQ(committedOpacity(linked.view), offsetY_);

  commitCount_ = 0;
  runFrames(20);
  EXPECT_EQ(commitCount_, 0);
}

TEST_P(EventCommitTests, viewCullingGetsTheValuesInEveryFrame) {
  ReactNativeFeatureFlags::dangerouslyReset();
  ReactNativeFeatureFlags::override(
      std::make_unique<ViewCullingFeatureFlags>());
  const auto linked = addScrollLinkedView();

  for (auto offsetY = 1; offsetY <= 20; offsetY++) {
    scrollTo(linked, offsetY);
    runFrame();
    EXPECT_EQ(committedOpacity(linked.view), offsetY);
  }
}

TEST_P(EventCommitTests, eventsWithLongPausesAreCommittedInTheNextFrame) {
  const auto linked = addScrollLinkedView();

  for (auto offsetY = 1; offsetY <= 5; offsetY++) {
    scrollTo(linked, offsetY);
    runFrame();
    EXPECT_EQ(committedOpacity(linked.view), offsetY);
    EXPECT_EQ(commitCount_, offsetY);
    runFrames(12);
  }
  EXPECT_EQ(commitCount_, 5);
}

TEST_P(EventCommitTests, frameBetweenTwoEventsIsNoPause) {
  const auto linked = addScrollLinkedView();

  // The display runs at 120 Hz, but events come at 60 Hz.
  for (auto offsetY = 1; offsetY <= 60; offsetY++) {
    scrollTo(linked, offsetY);
    runFrame(SingleFrameIntervalMs / 2);
    runFrame(SingleFrameIntervalMs / 2);
  }
  EXPECT_GE(commitCount_, 9);
  EXPECT_LE(commitCount_, 11);

  runFrame(SingleFrameIntervalMs / 2);
  runFrame(SingleFrameIntervalMs / 2);
  EXPECT_EQ(committedOpacity(linked.view), 60);
}

TEST_P(EventCommitTests, repeatedEventIsCommittedAtOnce) {
  const auto linked = addScrollLinkedView();
  scrollForOneSecond(linked);
  EXPECT_LT(committedOpacity(linked.view), offsetY_);

  // Scroll views on iOS do this when they have stopped.
  scrollTo(linked, offsetY_);
  EXPECT_EQ(committedOpacity(linked.view), offsetY_);
}

TEST_P(EventCommitTests, valuesAreCommittedBeforeATouch) {
  const auto linked = addScrollLinkedView();
  scrollForOneSecond(linked);
  EXPECT_LT(committedOpacity(linked.view), offsetY_);

  const auto touchedView = nextTag_++;
  const auto dispatchTouchStart = [this, touchedView]() {
    (*nodesManager_->getEventEmitterListener())(
        touchedView,
        "touchStart",
        DynamicEventPayload(folly::dynamic::object()));
  };
  dispatchTouchStart();
  EXPECT_EQ(committedOpacity(linked.view), offsetY_);

  // Another touch has nothing to commit.
  commitCount_ = 0;
  dispatchTouchStart();
  EXPECT_EQ(commitCount_, 0);

  scrollForOneSecond(linked);
  EXPECT_LE(commitCount_, 11);
}

TEST_P(EventCommitTests, eventsWithoutAChangeAreCommittedAboutEvery100Ms) {
  const auto linked = addScrollLinkedView();

  for (auto frame = 0; frame < 60; frame++) {
    scrollTo(linked, 0);
    runFrame();
  }
  EXPECT_LE(commitCount_, 11);
}

TEST_P(EventCommitTests, valueWithoutItsDriverIsCommitted) {
  const auto linked = addScrollLinkedView();
  scrollForOneSecond(linked);
  EXPECT_LT(committedOpacity(linked.view), offsetY_);

  nodesManager_->removeAnimatedEventFromView(
      linked.scrollView, "scroll", linked.value);
  runFrame();
  EXPECT_EQ(committedOpacity(linked.view), offsetY_);

  // Also if the driver is removed in the first frame after its event.
  const auto other = addScrollLinkedView();
  runFrames(20);
  scrollTo(other, 1);
  nodesManager_->removeAnimatedEventFromView(
      other.scrollView, "scroll", other.value);
  runFrame();
  EXPECT_EQ(committedOpacity(other.view), 1);
}

TEST_P(EventCommitTests, viewsThatStopEarlierAreCommittedToo) {
  const auto first = addScrollLinkedView();
  const auto second = addScrollLinkedView();
  for (auto offsetY = 1; offsetY <= 60; offsetY++) {
    scrollTo(first, offsetY);
    scrollTo(second, offsetY);
    runFrame();
  }
  EXPECT_LE(commitCount_, 11);

  // The second one goes on, so there is no pause.
  for (auto offsetY = 61; offsetY <= 67; offsetY++) {
    scrollTo(second, offsetY);
    runFrame();
  }
  EXPECT_EQ(committedOpacity(first.view), 60);

  runFrame();
  EXPECT_EQ(committedOpacity(second.view), 67);
}

TEST_P(EventCommitTests, animationIsCommittedWhenItEndsDuringEvents) {
  const auto linked = addScrollLinkedView();
  const auto value = addValue();
  const auto view = addViewWithOpacity(value);
  scrollForOneSecond(linked);

  nodesManager_->startAnimatingNode(
      nextTag_++,
      value,
      folly::dynamic::object("type", "frames")(
          "frames", folly::dynamic::array(0.0, 0.5, 1.0))("toValue", 1),
      std::nullopt);
  for (auto frame = 0; frame < 10 && mountedOpacity(view) < 1; frame++) {
    EXPECT_EQ(committedOpacity(view), 0);
    scrollTo(linked, ++offsetY_);
    runFrame();
  }
  EXPECT_EQ(mountedOpacity(view), 1);
  EXPECT_EQ(committedOpacity(view), 1);
}

TEST_P(EventCommitTests, animationThatStartsInAPauseDoesNotDelayTheCommit) {
  const auto linked = addScrollLinkedView();
  const auto value = addValue();
  const auto view = addViewWithOpacity(value);
  scrollForOneSecond(linked);
  EXPECT_LT(committedOpacity(linked.view), offsetY_);

  // For example, a header that snaps when the scroll has ended.
  nodesManager_->startAnimatingNode(
      nextTag_++,
      value,
      folly::dynamic::object("type", "frames")(
          "frames", folly::dynamic::array(0.1, 0.25, 0.5, 0.75, 1.0))(
          "toValue", 1),
      std::nullopt);
  runFrame();
  EXPECT_GT(mountedOpacity(view), 0);
  EXPECT_EQ(committedOpacity(linked.view), offsetY_);

  commitCount_ = 0;
  runFrame();
  EXPECT_LT(mountedOpacity(view), 1);
  EXPECT_EQ(commitCount_, 0);
}

TEST_P(EventCommitTests, eventsAndFramesCanHaveDifferentClocks) {
  if (!useSharedBackend()) {
    GTEST_SKIP() << "Events and frames have the same clock.";
  }
  const auto linked = addScrollLinkedView();

  for (const auto offsetMs : {-1e6, 1e6}) {
    eventClockOffsetMs_ = offsetMs;
    // An event that changes nothing uses the clock of the events.
    scrollTo(linked, offsetY_);
    scrollForOneSecond(linked);
    scrollTo(linked, offsetY_);
    scrollForOneSecond(linked);
    runFrame();
    EXPECT_EQ(committedOpacity(linked.view), offsetY_);
  }
}

INSTANTIATE_TEST_SUITE_P(
    AnimationBackends,
    EventCommitTests,
    testing::Bool(),
    [](const testing::TestParamInfo<bool>& info) {
      return info.param ? "Shared" : "Legacy";
    });

} // namespace facebook::react
