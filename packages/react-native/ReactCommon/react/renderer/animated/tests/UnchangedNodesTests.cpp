/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "AnimationTestsBase.h"

#include <react/renderer/animated/drivers/AnimationDriverUtils.h>
#include <react/renderer/components/scrollview/ScrollEvent.h>
#include <react/renderer/components/view/ViewShadowNode.h>
#include <react/renderer/element/ComponentBuilder.h>
#include <react/renderer/element/Element.h>
#include <react/renderer/element/testUtils.h>
#include <react/renderer/graphics/Color.h>
#include <chrono>
#include <cmath>

namespace facebook::react {

namespace {

// Passes the result of an event to the test.
class RecordingAnimationBackend : public UIManagerAnimationBackend {
 public:
  explicit RecordingAnimationBackend(
      std::function<void(AnimationMutations&&)> onMutations)
      : onMutations_(std::move(onMutations)) {}

  void onAnimationFrame(AnimationTimestamp /*timestamp*/) override {}
  CallbackId start(const Callback& /*callback*/) override {
    return 0;
  }
  void stop(CallbackId /*callbackId*/) override {}
  void clearRegistry(SurfaceId /*surfaceId*/) override {
    registryClearCount_++;
  }
  void clearRegistryOnSurfaceStop(SurfaceId /*surfaceId*/) override {}
  uint32_t getRegistryClearCount() const override {
    return registryClearCount_;
  }
  void trigger() override {}
  void pushAnimationMutations(const Callback& callback) override {
    onMutations_(callback(AnimationTimestamp{0}));
  }
  void registerJSInvoker(std::shared_ptr<CallInvoker> /*jsInvoker*/) override {}

 private:
  std::function<void(AnimationMutations&&)> onMutations_;
  uint32_t registryClearCount_{0};
};

} // namespace

// An update skips the nodes whose inputs did not change. These tests check that
// it skips them, and that it does not skip a node that has to be updated. They
// run with and without the shared animation backend.
class UnchangedNodesTests : public AnimationTestsBase,
                            public testing::WithParamInterface<bool> {
 protected:
  static constexpr SurfaceId kSurfaceId = 1;

  static bool useSharedBackend() {
    return GetParam();
  }

  void SetUp() override {
    now_ = 0;
    g_setNativeAnimatedNowTimestampFunction([]() {
      return std::chrono::steady_clock::time_point(
          std::chrono::microseconds(static_cast<int64_t>(now_ * 1000)));
    });
    if (useSharedBackend()) {
      nodesManager_ = std::make_shared<NativeAnimatedNodesManager>(backend_);
    } else {
      nodesManager_ = std::make_shared<NativeAnimatedNodesManager>(
          [this](Tag viewTag, const folly::dynamic& props) {
            updateCounts_[viewTag]++;
            mountedProps_[viewTag].update(props);
          },
          [this](const std::unordered_map<Tag, folly::dynamic>& updates) {
            commitCount_++;
            for (const auto& [viewTag, props] : updates) {
              committedProps_[viewTag] = props;
            }
          },
          [this](
              SurfaceId /*surfaceId*/,
              const RawValue& /*value*/,
              SharedColor& result) { result = platformColor_; });
    }
    // Marks this thread as the render thread.
    runFrame();

    scrollTag_ = addValue(0);
    nodesManager_->addAnimatedEventToView(
        scrollViewTag_,
        "scroll",
        folly::dynamic::object("animatedValueTag", scrollTag_)(
            "nativeEventPath", folly::dynamic::array("contentOffset", "y")));
  }

  void TearDown() override {
    g_setNativeAnimatedNowTimestampFunction(&std::chrono::steady_clock::now);
  }

  Tag addNode(
      const folly::dynamic& config,
      const std::vector<Tag>& inputs = {}) {
    const auto tag = nextTag_++;
    nodesManager_->createAnimatedNode(tag, config);
    for (const auto input : inputs) {
      nodesManager_->connectAnimatedNodes(input, tag);
    }
    return tag;
  }

  Tag addValue(double value) {
    return addNode(
        folly::dynamic::object("type", "value")("value", value)("offset", 0));
  }

  // Goes from 0 to 1 while the input goes from `start` to `end`.
  Tag addInterpolation(
      Tag input,
      double start,
      double end,
      const folly::dynamic& outputRange = folly::dynamic::array(0, 1),
      const std::string& outputType = "number") {
    return addNode(
        folly::dynamic::object("type", "interpolation")(
            "inputRange", folly::dynamic::array(start, end))(
            "outputRange", outputRange)("outputType", outputType)(
            "extrapolateLeft", "clamp")("extrapolateRight", "clamp"),
        {input});
  }

  Tag addOperator(const std::string& type, Tag first, Tag second) {
    return addNode(
        folly::dynamic::object("type", type)(
            "input", folly::dynamic::array(first, second)),
        {first, second});
  }

  // A props node that is not connected to a view yet.
  Tag addProps(Tag input, const std::string& propName = "opacity") {
    const auto styleTag = addNode(
        folly::dynamic::object("type", "style")(
            "style", folly::dynamic::object(propName, input)),
        {input});
    return addNode(
        folly::dynamic::object("type", "props")(
            "props", folly::dynamic::object("style", styleTag))("rootTag", 1),
        {styleTag});
  }

  void connectView(Tag propsTag, Tag viewTag) {
    mountedProps_.try_emplace(viewTag, folly::dynamic::object());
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
  }

  Tag addView(Tag input, const std::string& propName = "opacity") {
    const auto viewTag = nextTag_++;
    connectView(addProps(input, propName), viewTag);
    return viewTag;
  }

  void scrollTo(double offsetY) {
    offsetY_ = offsetY;
    ScrollEvent scrollEvent;
    scrollEvent.contentOffset = {.x = 0, .y = static_cast<Float>(offsetY)};
    (*nodesManager_->getEventEmitterListener())(
        scrollViewTag_, "scroll", scrollEvent);
  }

  void runFrame() {
    now_ += SingleFrameIntervalMs;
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

  // While events keep coming, their values wait. They are committed when no
  // event came between frames for 15 ms.
  void runFramesUntilCommit() {
    runFrames(3);
  }

  // Like AnimationBackend: a commit contains all updates of the surface so far.
  void applyMutations(AnimationMutations&& mutations) {
    for (const auto& mutation : mutations.batch) {
      updateCounts_[mutation.tag]++;
      mountedProps_[mutation.tag].update(mutation.props.rawProps->toDynamic());
    }
    if (mutations.asyncFlushSurfaces.contains(kSurfaceId)) {
      commitCount_++;
      committedProps_ = mountedProps_;
    }
  }

  void startAnimation(Tag value, const folly::dynamic& frames, double toValue) {
    nodesManager_->startAnimatingNode(
        nextTag_++,
        value,
        folly::dynamic::object("type", "frames")("frames", frames)(
            "toValue", toValue),
        std::nullopt);
  }

  // `value` follows `toValue` with an animation of three frames. The first one
  // moves it already: a frame that changes no view ends the event, and that
  // starts the animation again.
  void addTracking(Tag value, Tag toValue) {
    addNode(
        folly::dynamic::object("type", "tracking")("animationId", nextTag_++)(
            "toValue", toValue)("value", value)(
            "animationConfig",
            folly::dynamic::object("type", "frames")(
                "frames", folly::dynamic::array(0.2, 0.6, 1))),
        {toValue});
  }

  // Updates all nodes for the first time. An event that changes nothing then
  // commits the first update of each view.
  void settle() {
    runFrame();
    scrollTo(offsetY_);
    runFramesUntilCommit();
    updateCounts_.clear();
    commitCount_ = 0;
  }

  double mountedOpacity(Tag viewTag) {
    return mountedProps_[viewTag]["opacity"].asDouble();
  }

  double committedOpacity(Tag viewTag) {
    return committedProps_[viewTag]["opacity"].asDouble();
  }

  Tag nextTag_{1};
  Tag scrollViewTag_{nextTag_++};
  Tag scrollTag_{};
  // The current time in milliseconds.
  static inline double now_{0};
  double offsetY_{0};
  SharedColor platformColor_{blackColor()};
  std::shared_ptr<RecordingAnimationBackend> backend_ =
      std::make_shared<RecordingAnimationBackend>(
          [this](AnimationMutations&& mutations) {
            applyMutations(std::move(mutations));
          });
  ComponentBuilder componentBuilder_{
      simpleComponentBuilder(std::make_shared<ContextContainer>())};
  std::unordered_map<Tag, std::shared_ptr<ViewShadowNode>> shadowNodes_;
  std::unordered_map<Tag, int> updateCounts_;
  int commitCount_{0};
  std::unordered_map<Tag, folly::dynamic> mountedProps_;
  std::unordered_map<Tag, folly::dynamic> committedProps_;
};

TEST_P(UnchangedNodesTests, eventUpdatesOnlyTheViewsThatChange) {
  const auto first = addView(addInterpolation(scrollTag_, 0, 100));
  const auto second = addView(addInterpolation(scrollTag_, 100, 200));
  settle();

  scrollTo(50);
  EXPECT_EQ(mountedOpacity(first), 0.5);
  EXPECT_EQ(updateCounts_[first], 1);
  EXPECT_EQ(updateCounts_[second], 0);

  // The pause after an event commits its updates to the shadow tree.
  EXPECT_EQ(commitCount_, 0);
  runFramesUntilCommit();
  EXPECT_EQ(committedOpacity(first), 0.5);
  EXPECT_EQ(commitCount_, 1);
}

TEST_P(UnchangedNodesTests, eventThatChangesNoViewCommitsEarlierUpdatesOnce) {
  const auto view = addView(addInterpolation(scrollTag_, 0, 100));
  settle();

  scrollTo(100);
  scrollTo(200);
  runFramesUntilCommit();
  EXPECT_EQ(committedOpacity(view), 1);
  EXPECT_EQ(commitCount_, 1);

  // Something else changed the shadow tree. The shared backend repairs that in
  // a commit hook. Without it, the end of the next event does.
  committedProps_[view] = folly::dynamic::object("opacity", 0);
  scrollTo(300);
  runFramesUntilCommit();
  EXPECT_EQ(commitCount_, useSharedBackend() ? 1 : 2);
  EXPECT_EQ(committedOpacity(view), useSharedBackend() ? 0 : 1);

  scrollTo(50);
  runFramesUntilCommit();
  EXPECT_EQ(committedOpacity(view), 0.5);
}

TEST_P(UnchangedNodesTests, eventThatChangesNoViewCommitsOtherViews) {
  if (!useSharedBackend()) {
    GTEST_SKIP() << "A commit contains only the views of the event.";
  }
  const auto value = addValue(0);
  const auto view = addView(addInterpolation(value, 0, 100));
  addView(addInterpolation(scrollTag_, 0, 100));
  scrollTo(200);
  settle();

  // Nothing commits a value that is set without an animation.
  nodesManager_->setAnimatedNodeValue(value, 50);
  runFrames(2);
  EXPECT_EQ(mountedOpacity(view), 0.5);
  EXPECT_EQ(committedOpacity(view), 0);

  scrollTo(300);
  runFramesUntilCommit();
  EXPECT_EQ(committedOpacity(view), 0.5);
}

TEST_P(UnchangedNodesTests, commitOfReactUpdatesUnchangedViewsOnce) {
  if (!useSharedBackend()) {
    GTEST_SKIP() << "The end of each event commits every view.";
  }
  const auto view = addView(addInterpolation(scrollTag_, 0, 100));
  scrollTo(200);
  settle();

  // React renders an older value.
  mountedProps_[view] = folly::dynamic::object("opacity", 0.5);
  committedProps_ = mountedProps_;
  backend_->clearRegistry(kSurfaceId);
  scrollTo(300);
  EXPECT_EQ(mountedOpacity(view), 1);
  runFramesUntilCommit();
  EXPECT_EQ(committedOpacity(view), 1);
  EXPECT_EQ(updateCounts_[view], 1);

  scrollTo(400);
  runFramesUntilCommit();
  EXPECT_EQ(updateCounts_[view], 1);
  EXPECT_EQ(commitCount_, 1);
}

TEST_P(UnchangedNodesTests, eventCommitsUnchangedLayoutProps) {
  if (useSharedBackend()) {
    GTEST_SKIP() << "It repeats an update only after a commit of React.";
  }
  const auto view = addView(addInterpolation(scrollTag_, 0, 100), "width");
  scrollTo(200);
  settle();

  // React renders an older value.
  committedProps_[view] = folly::dynamic::object("width", 0.5);
  scrollTo(300);
  EXPECT_EQ(committedProps_[view]["width"], 1);
}

TEST_P(UnchangedNodesTests, finishedAnimationCommitsViewsThatChangedEarlier) {
  const auto value = addValue(0);
  const auto view = addView(addInterpolation(value, 0, 25));
  settle();

  // The view gets to its last value in the frame before the last one.
  startAnimation(value, folly::dynamic::array(0, 0.5, 1), 100);
  runFrame();
  runFrame();
  EXPECT_NEAR(nodesManager_->getValue(value).value(), 50, 0.1);
  EXPECT_EQ(mountedOpacity(view), 1);
  EXPECT_EQ(commitCount_, 0);

  runFrame();
  EXPECT_EQ(nodesManager_->getValue(value), 100);
  EXPECT_EQ(committedOpacity(view), 1);
}

TEST_P(UnchangedNodesTests, offsetMovesTheViewAlthoughTheRawValueStays) {
  const auto value = addValue(10);
  const auto view = addView(addInterpolation(value, 0, 100));
  settle();

  nodesManager_->setAnimatedNodeOffset(value, 40);
  runFrame();
  EXPECT_EQ(mountedOpacity(view), 0.5);

  // Moves the offset into the value, and back. The sum stays the same.
  nodesManager_->flattenAnimatedNodeOffset(value);
  nodesManager_->setAnimatedNodeValue(value, 60);
  runFrame();
  EXPECT_EQ(mountedOpacity(view), 0.6);
  nodesManager_->extractAnimatedNodeOffsetOp(value);
  nodesManager_->setAnimatedNodeValue(value, 20);
  runFrame();
  EXPECT_EQ(mountedOpacity(view), 0.8);

  nodesManager_->setAnimatedNodeOffset(value, 5);
  nodesManager_->setAnimatedNodeValue(value, 20);
  runFrame();
  EXPECT_EQ(mountedOpacity(view), 0.25);
}

TEST_P(UnchangedNodesTests, anyInputUpdatesANodeWithSeveralInputs) {
  // The second input is one node further away from the scroll position.
  const auto near = addInterpolation(scrollTag_, 0, 100);
  const auto far =
      addInterpolation(addInterpolation(scrollTag_, 100, 300), 0, 0.5);
  const auto nearFirst = addView(addOperator("addition", near, far));
  const auto farFirst = addView(addOperator("addition", far, near));
  settle();

  for (const auto& [offset, sum] : std::vector<std::pair<double, double>>{
           {50, 0.5}, {100, 1}, {150, 1.5}, {200, 2}, {400, 2}, {25, 0.25}}) {
    scrollTo(offset);
    EXPECT_EQ(mountedOpacity(nearFirst), sum) << "at " << offset;
    EXPECT_EQ(mountedOpacity(farFirst), sum) << "at " << offset;
    runFramesUntilCommit();
    EXPECT_EQ(committedOpacity(nearFirst), sum) << "at " << offset;
    EXPECT_EQ(committedOpacity(farFirst), sum) << "at " << offset;
  }
}

TEST_P(UnchangedNodesTests, diffClampFollowsAnInputThatPauses) {
  // Does not change below the offset 100 and above the offset 200.
  const auto input =
      addInterpolation(scrollTag_, 100, 200, folly::dynamic::array(0, 100));
  const auto clamped = addNode(
      folly::dynamic::object("type", "diffclamp")("input", input)("min", 0)(
          "max", 50),
      {input});
  const auto view = addView(clamped);
  settle();

  for (const auto& [offset, value] : std::vector<std::pair<double, double>>{
           {130, 30}, {200, 50}, {250, 50}, {300, 50}, {180, 30}, {190, 40}}) {
    scrollTo(offset);
    EXPECT_EQ(mountedOpacity(view), value) << "at " << offset;
  }
}

TEST_P(UnchangedNodesTests, connectedViewGetsAValueThatDoesNotChange) {
  const auto derived = addInterpolation(scrollTag_, 0, 100);
  addView(derived);
  scrollTo(200);
  settle();

  const auto props = addProps(derived);
  connectView(props, 1001);
  runFrame();
  EXPECT_EQ(mountedOpacity(1001), 1);

  // The same props node moves to another view.
  nodesManager_->disconnectAnimatedNodeFromView(props, 1001);
  runFrame();
  connectView(props, 1002);
  runFrame();
  EXPECT_EQ(mountedOpacity(1002), 1);
}

TEST_P(UnchangedNodesTests, reconnectedNodeGetsItsNewInput) {
  const auto first = addValue(0);
  const auto second = addValue(100);
  const auto derived = addInterpolation(first, 0, 100);
  const auto view = addView(derived);
  settle();

  nodesManager_->disconnectAnimatedNodes(first, derived);
  nodesManager_->connectAnimatedNodes(second, derived);
  runFrame();
  EXPECT_EQ(mountedOpacity(view), 1);
}

TEST_P(UnchangedNodesTests, platformColorIsResolvedOnEveryUpdate) {
  if (useSharedBackend()) {
    GTEST_SKIP() << "The shared backend does not resolve platform colors.";
  }
  const auto view = addView(
      addInterpolation(
          addInterpolation(scrollTag_, 0, 100),
          0,
          1,
          folly::dynamic::array(
              folly::dynamic::object("resource_paths", "a"),
              folly::dynamic::object("resource_paths", "b")),
          "platform_color"),
      "backgroundColor");
  scrollTo(200);
  settle();

  // After a change of the appearance, the same value is another color.
  platformColor_ = whiteColor();
  scrollTo(300);
  EXPECT_EQ(
      mountedProps_[view]["backgroundColor"].asInt(),
      static_cast<int32_t>(*whiteColor()));
}

TEST_P(UnchangedNodesTests, trackingNodeStartsItsAnimationAgain) {
  const auto value = addValue(0);
  const auto view = addView(value);
  addTracking(value, addInterpolation(scrollTag_, 0, 100));
  scrollTo(200);
  runFrames(10);
  EXPECT_EQ(mountedOpacity(view), 1);

  // Follows the same `toValue` again after something else moved the value.
  nodesManager_->setAnimatedNodeValue(value, 0);
  runFrames(10);
  EXPECT_EQ(mountedOpacity(view), 0);
  scrollTo(300);
  runFrames(10);
  EXPECT_EQ(mountedOpacity(view), 1);
}

TEST_P(UnchangedNodesTests, unchangedViewsDoNotEndTheEventAnimation) {
  // Follows the scroll position. The end of the event animation would start
  // its animation again.
  const auto follower = addValue(0);
  addTracking(follower, scrollTag_);
  // This animation runs next to it, and does not change its view.
  const auto value = addValue(0);
  const auto view = addView(addInterpolation(value, 1000, 2000));
  settle();

  startAnimation(value, folly::dynamic::array(0, 0.2, 0.4, 0.6, 0.8, 1), 100);
  runFrame();
  runFrame();
  scrollTo(100);
  runFrame();
  runFrame();
  EXPECT_NEAR(nodesManager_->getValue(follower).value(), 60, 0.1);
  runFrame();
  EXPECT_EQ(nodesManager_->getValue(follower), 100);
  EXPECT_EQ(updateCounts_[view], 0);
}

TEST_P(UnchangedNodesTests, listenersGetEveryValueOnce) {
  const auto derived = addInterpolation(scrollTag_, 0, 100);
  // NaN is not equal to itself, so the listener gets it after every update.
  const auto zero =
      addInterpolation(scrollTag_, 0, 100, folly::dynamic::array(0, 0));
  const auto notANumber = addOperator("division", zero, zero);
  settle();

  std::vector<double> values;
  auto nanCount = 0;
  nodesManager_->startListeningToAnimatedNodeValue(
      derived, [&values](double value) { values.push_back(value); });
  nodesManager_->startListeningToAnimatedNodeValue(
      notANumber, [&nanCount](double value) {
        EXPECT_TRUE(std::isnan(value));
        nanCount++;
      });
  for (const auto offset : {25, 50, 50, 100, 200, 300, 50}) {
    scrollTo(offset);
  }
  EXPECT_EQ(values, (std::vector<double>{0.25, 0.5, 1, 0.5}));
  EXPECT_GE(nanCount, 6);
}

INSTANTIATE_TEST_SUITE_P(
    AnimationBackends,
    UnchangedNodesTests,
    testing::Bool(),
    [](const testing::TestParamInfo<bool>& info) {
      return info.param ? "shared" : "notShared";
    });

} // namespace facebook::react
