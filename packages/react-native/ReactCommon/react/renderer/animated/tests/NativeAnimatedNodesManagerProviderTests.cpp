/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <gtest/gtest.h>
#include <hermes/hermes.h>
#include <react/featureflags/ReactNativeFeatureFlags.h>
#include <react/featureflags/ReactNativeFeatureFlagsDefaults.h>
#include <react/renderer/animated/NativeAnimatedNodesManagerProvider.h>
#include <react/renderer/animationbackend/AnimationBackend.h>
#include <react/renderer/components/view/ViewComponentDescriptor.h>
#include <react/renderer/pointerevents/W3CPointerEvent.h>
#include <react/renderer/uimanager/UIManager.h>
#include <react/renderer/uimanager/UIManagerBinding.h>
#include <react/renderer/uimanager/UIManagerDelegate.h>

#include <memory>
#include <string>
#include <vector>

namespace facebook::react {

namespace {

constexpr Tag kChildTag = 2;
constexpr Tag kParentTag = 4;

class TestFeatureFlags : public ReactNativeFeatureFlagsDefaults {
 public:
  bool enableSharedPointerEventsBackend() override {
    return true;
  }
};

class TestAnimationChoreographer : public AnimationChoreographer {
 public:
  void resume() override {}
  void pause() override {}
};

/*
 * Keeps the listener of native events, like the scheduler.
 */
class TestUIManagerDelegate : public UIManagerDelegate {
 public:
  std::shared_ptr<const EventListener> listener;

  void uiManagerShouldAddEventListener(
      std::shared_ptr<const EventListener> newListener) override {
    listener = std::move(newListener);
  }

  void uiManagerDidFinishTransaction(
      std::shared_ptr<const MountingCoordinator> /*mountingCoordinator*/,
      bool /*mountSynchronously*/) override {}
  void uiManagerDidCreateShadowNode(const ShadowNode& /*shadowNode*/) override {
  }
  void uiManagerDidDispatchCommand(
      const std::shared_ptr<const ShadowNode>& /*shadowNode*/,
      const std::string& /*commandName*/,
      const folly::dynamic& /*args*/) override {}
  void uiManagerDidSendAccessibilityEvent(
      const std::shared_ptr<const ShadowNode>& /*shadowNode*/,
      const std::string& /*eventType*/) override {}
  void uiManagerDidSetIsJSResponder(
      const std::shared_ptr<const ShadowNode>& /*shadowNode*/,
      bool /*isJSResponder*/,
      bool /*blockNativeResponder*/) override {}
  void uiManagerShouldSynchronouslyUpdateViewOnUIThread(
      Tag /*tag*/,
      const folly::dynamic& /*props*/) override {}
  void uiManagerShouldSynchronouslyUpdateAnimatedProps(
      const std::unordered_map<Tag, AnimatedProps>& /*updates*/) override {}
  void uiManagerDidUpdateShadowTree(
      const std::unordered_map<Tag, folly::dynamic>& /*tagToProps*/) override {}
  void uiManagerShouldRemoveEventListener(
      const std::shared_ptr<const EventListener>& /*listener*/) override {}
  void uiManagerDidStartSurface(const ShadowTree& /*shadowTree*/) override {}
  void uiManagerDidFinishReactCommit(
      const ShadowTree& /*shadowTree*/) override {}
  void uiManagerShouldAddOnSurfaceStartCallback(
      OnSurfaceStartCallback&& /*callback*/) override {}
  void uiManagerDidCaptureViewSnapshot(Tag /*tag*/, SurfaceId /*surfaceId*/)
      override {}
  void uiManagerDidSetViewSnapshot(
      Tag /*sourceTag*/,
      Tag /*targetTag*/,
      SurfaceId /*surfaceId*/) override {}
  void uiManagerDidClearPendingSnapshots() override {}
};

} // namespace

class NativeAnimatedNodesManagerProviderTests : public ::testing::Test {
 protected:
  // Before the test is created: its members read the flags.
  static void SetUpTestSuite() {
    ReactNativeFeatureFlags::dangerouslyReset();
    ReactNativeFeatureFlags::override(std::make_unique<TestFeatureFlags>());
  }

  static void TearDownTestSuite() {
    ReactNativeFeatureFlags::dangerouslyReset();
  }

  void SetUp() override {
    uiManager_->setDelegate(&delegate_);
    uiManager_->unstable_setAnimationBackend(animationBackend_);
    UIManagerBinding::createAndInstallIfNeeded(*runtime_, uiManager_);
  }

  void TearDown() override {
    uiManager_->setDelegate(nullptr);
  }

  std::shared_ptr<const ShadowNode> createView(
      Tag tag,
      const std::vector<std::shared_ptr<const ShadowNode>>& children) {
    auto family = componentDescriptor_.createFamily(
        {.tag = tag,
         .surfaceId = 1,
         .instanceHandle = std::make_shared<InstanceHandle>(
             *runtime_, jsi::Object(*runtime_), tag)});
    return componentDescriptor_.createShadowNode(
        {.props = ViewShadowNode::defaultSharedProps(),
         .children = std::make_shared<
             const std::vector<std::shared_ptr<const ShadowNode>>>(children)},
        family);
  }

  /*
   * What happens on the UI thread when a pointer does something on the child.
   */
  void dispatchPointerEvent(const std::string& type) {
    auto family = child_->getFamilyShared();
    (*delegate_.listener)(RawEvent(
        type,
        std::make_shared<W3CPointerEvent>(),
        family->getEventEmitter()->getEventTarget(),
        family));
  }

  std::unique_ptr<jsi::Runtime> runtime_{hermes::makeHermesRuntime()};
  std::shared_ptr<ContextContainer> contextContainer_{
      std::make_shared<ContextContainer>()};
  TestUIManagerDelegate delegate_;
  std::shared_ptr<UIManager> uiManager_{std::make_shared<UIManager>(
      [](std::function<void(jsi::Runtime&)>&& /*callback*/) {},
      contextContainer_)};
  std::shared_ptr<AnimationBackend> animationBackend_{
      std::make_shared<AnimationBackend>(
          std::make_shared<TestAnimationChoreographer>(),
          uiManager_)};
  ViewComponentDescriptor componentDescriptor_{ComponentDescriptorParameters{
      .eventDispatcher = {},
      .contextContainer = contextContainer_,
      .flavor = nullptr}};
  std::shared_ptr<const ShadowNode> child_{createView(kChildTag, {})};
  std::shared_ptr<const ShadowNode> parent_{createView(kParentTag, {child_})};
  NativeAnimatedNodesManagerProvider provider_;
};

/*
 * Other native code can start animations by pointer events too. It does not
 * have to know which view in a view is under the pointer.
 */
TEST_F(
    NativeAnimatedNodesManagerProviderTests,
    everyListenerHearsPointerEventsThatBubble) {
  provider_.getOrCreate(*runtime_, nullptr);
  auto heard = std::vector<std::string>{};
  provider_.addEventEmitterListener(
      std::make_shared<EventEmitterListener>(
          [&](Tag tag,
              const std::string& type,
              const EventPayload& /*payload*/) {
            heard.push_back(type + " " + std::to_string(tag));
            return false;
          }));

  dispatchPointerEvent("topPointerDown");
  EXPECT_EQ(
      heard,
      (std::vector<std::string>{"topPointerDown 2", "topPointerDown 4"}));

  // Each view gets one of its own.
  heard.clear();
  dispatchPointerEvent("topPointerEnter");
  EXPECT_EQ(heard, (std::vector<std::string>{"topPointerEnter 2"}));
}

} // namespace facebook::react
