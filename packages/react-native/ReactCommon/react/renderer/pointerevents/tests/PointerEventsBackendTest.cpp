/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <gmock/gmock.h>
#include <gtest/gtest.h>
#include <hermes/hermes.h>
#include <react/renderer/components/view/ViewComponentDescriptor.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/core/ConcreteShadowNode.h>
#include <react/renderer/core/EventDispatcher.h>
#include <react/renderer/mounting/ShadowTree.h>
#include <react/renderer/pointerevents/PointerEventRules.h>
#include <react/renderer/pointerevents/PointerEventsBackend.h>
#include <react/renderer/runtimescheduler/RuntimeScheduler.h>
#include <react/renderer/uimanager/UIManager.h>

#include <algorithm>
#include <atomic>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <numbers>
#include <numeric>
#include <random>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace facebook::react {

namespace {

constexpr SurfaceId kSurfaceId = 1;
constexpr int kPointerId = 7;

class TestEventBeat final : public EventBeat {
 public:
  using EventBeat::EventBeat;
  using EventBeat::induce;
};

using Events = std::vector<std::string>;

Events getEventNames() {
  auto names = Events{};
  for (const auto& description : getPointerEventDescriptions()) {
    names.push_back(description.name);
  }
  return names;
}

// A text in a text is a node, but not a view.
constexpr char kTextName[] = "Text";
using TextShadowNode = ConcreteShadowNode<kTextName, ShadowNode, Props>;

} // namespace

/*
 * There is only one thread in these tests. `runJavaScript()` is the moment in
 * which JavaScript gets to the events that wait for it. A handler that calls
 * `submit()` stands for input that arrives while it runs.
 */
class PointerEventsBackendTest : public ::testing::Test {
 protected:
  PointerEventsBackendTest() {
    auto eventBeatOwner = std::make_shared<EventBeat::OwnerBox>();
    auto eventBeat =
        std::make_unique<TestEventBeat>(eventBeatOwner, runtimeScheduler_);
    eventBeat_ = eventBeat.get();
    eventDispatcher_ = std::make_shared<EventDispatcher>(
        EventQueueProcessor(
            [this](
                jsi::Runtime& runtime,
                const EventTarget* /*eventTarget*/,
                const std::string& /*type*/,
                ReactEventPriority /*priority*/,
                const EventPayload& payload,
                HighResTimeStamp /*timeStamp*/) {
              queueEntryCount_++;
              backend_->dispatchEvents(
                  runtime,
                  payload,
                  [this](
                      EventTarget* /*eventTarget*/,
                      const std::string& type,
                      ReactEventPriority /*priority*/,
                      const EventPayload& payload,
                      HighResTimeStamp /*timeStamp*/) {
                    handler_(
                        type, static_cast<const W3CPointerEvent&>(payload));
                  });
            },
            [](jsi::Runtime& /*runtime*/) {},
            {},
            {}),
        std::move(eventBeat),
        StatePipe{},
        std::weak_ptr<EventLogger>{});
    eventBeatOwner->owner = eventDispatcher_;
    // What `setUpPointerEvents.js` does.
    runtime_->evaluateJavaScript(
        std::make_shared<jsi::StringBuffer>(
            "globalThis.RN$createPointerEventPayload = (...values) => ({values});"),
        "");
    eventDispatcher_->addListener(
        std::make_shared<const EventListener>([this](const RawEvent& event) {
          nativeEvents_.push_back(describe(
              event.type,
              static_cast<const W3CPointerEvent&>(*event.eventPayload)));
          return false;
        }));
  }

  void TearDown() override {
    stopSurface();
  }

  /*
   * Starts a surface with a new backend. `parents` has the parent of each view.
   * The root is 0, the first view is 1.
   */
  void startSurface(
      const std::vector<int>& parents,
      const Events& ignoredEvents = {"topPointerRawUpdate"}) {
    stopSurface();
    backend_ = std::make_shared<PointerEventsBackend>(
        uiManager_, eventDispatcher_, std::weak_ptr<EventLogger>{});
    uiManager_->setPointerEventsBackend(backend_);
    uiManager_->registerCommitHook(*backend_);
    for (const auto& description : getPointerEventDescriptions()) {
      if (std::ranges::find(ignoredEvents, description.name) ==
          ignoredEvents.end()) {
        backend_->addEventListener(nullptr, description.name);
      }
    }
    addSurface(parents);
  }

  /*
   * Starts a surface after the one before was stopped, with the same backend.
   */
  void addSurface(const std::vector<int>& parents) {
    auto size = Size{.width = 500, .height = 500};
    auto shadowTree = std::make_unique<ShadowTree>(
        kSurfaceId,
        LayoutConstraints{.minimumSize = size, .maximumSize = size},
        LayoutContext{},
        *uiManager_,
        *contextContainer_);
    parents_ = {0};
    parents_.insert(parents_.end(), parents.begin(), parents.end());
    removed_.assign(parents_.size(), false);
    families_.assign(parents_.size(), nullptr);
    families_[0] =
        shadowTree->getCurrentRevision().rootShadowNode->getFamilyShared();

    using Children = std::vector<std::shared_ptr<const ShadowNode>>;
    auto children = std::vector<Children>(parents_.size());
    for (auto view = parents_.size() - 1; view > 0; view--) {
      auto tag = getTag(static_cast<int>(view));
      auto family = componentDescriptor_.createFamily(
          {.tag = tag,
           .surfaceId = kSurfaceId,
           .instanceHandle = std::make_shared<InstanceHandle>(
               *runtime_, jsi::Object(*runtime_), tag)});
      families_[view] = family;
      std::ranges::reverse(children[view]);
      children[parents_[view]].push_back(componentDescriptor_.createShadowNode(
          {.props = ViewShadowNode::defaultSharedProps(),
           .children = std::make_shared<const Children>(children[view])},
          family));
    }
    std::ranges::reverse(children[0]);
    shadowTree->commit(
        [&](const RootShadowNode& root) {
          return std::make_shared<RootShadowNode>(
              root,
              ShadowNodeFragment{
                  .children = std::make_shared<const Children>(children[0])});
        },
        {});
    uiManager_->startSurface(
        std::move(shadowTree),
        "test",
        folly::dynamic::object,
        DisplayMode::Visible);
  }

  void stopSurface() {
    if (backend_ != nullptr) {
      if (auto shadowTree = uiManager_->stopSurface(kSurfaceId)) {
        shadowTree->commitEmptyTree();
      }
      uiManager_->unregisterCommitHook(*backend_);
      uiManager_->setPointerEventsBackend(nullptr);
      backend_ = nullptr;
    }
    nativeEvents_.clear();
  }

  static Tag getTag(int view) {
    return kSurfaceId + view;
  }

  /*
   * What React does when a handler removes a view.
   */
  void remove(int view) {
    auto removeFrom = [&](const ShadowNode& parent) {
      auto children = parent.getChildren();
      std::erase_if(children, [&](const auto& child) {
        return &child->getFamily() == families_[view].get();
      });
      return parent.clone(
          {.children = std::make_shared<
               const std::vector<std::shared_ptr<const ShadowNode>>>(
               std::move(children))});
    };
    auto parent = parents_[view];
    uiManager_->getShadowTreeRegistry().visit(
        kSurfaceId, [&](const ShadowTree& shadowTree) {
          shadowTree.commit(
              [&](const RootShadowNode& root) {
                return std::static_pointer_cast<RootShadowNode>(
                    parent == 0
                        ? removeFrom(root)
                        : root.cloneTree(*families_[parent], removeFrom));
              },
              {});
        });
    removed_[view] = true;
  }

  void setProps(int view, const std::shared_ptr<ViewShadowNodeProps>& props) {
    uiManager_->getShadowTreeRegistry().visit(
        kSurfaceId, [&](const ShadowTree& shadowTree) {
          shadowTree.commit(
              [&](const RootShadowNode& root) {
                return std::static_pointer_cast<RootShadowNode>(root.cloneTree(
                    *families_[view], [&](const ShadowNode& node) {
                      return node.clone({.props = props});
                    }));
              },
              {});
        });
  }

  void setTouchAction(
      int view,
      TouchAction touchAction,
      const Transform& transform = Transform::Identity()) {
    auto props = std::make_shared<ViewShadowNodeProps>();
    props->touchAction = touchAction;
    props->transform = transform;
    setProps(view, props);
  }

  /*
   * Lays a view out at a place in its parent. A platform finds only a view that
   * is not flattened.
   */
  void setFrame(
      int view,
      const Rect& frame,
      bool isFlattened,
      std::shared_ptr<ViewShadowNodeProps> props =
          std::make_shared<ViewShadowNodeProps>()) {
    using Position = yoga::Style::Length;
    using Dimension = yoga::Style::SizeLength;
    props->collapsable = isFlattened;
    auto& style = props->yogaStyle;
    style.setPositionType(yoga::PositionType::Absolute);
    style.setPosition(yoga::Edge::Left, Position::points(frame.origin.x));
    style.setPosition(yoga::Edge::Top, Position::points(frame.origin.y));
    style.setDimension(
        yoga::Dimension::Width, Dimension::points(frame.size.width));
    style.setDimension(
        yoga::Dimension::Height, Dimension::points(frame.size.height));
    setProps(view, props);
  }

  bool isRemoved(int view) const {
    return view != 0 && (removed_[view] || isRemoved(parents_[view]));
  }

  /*
   * A sample of a pointer that is over a view, or over what is left there. It
   * is at another place than the one before.
   */
  PointerSample
  makeSample(int view, int buttons, const std::string& pointerType = "mouse") {
    while (isRemoved(view)) {
      view = parents_[view];
    }
    auto sample = PointerSample{};
    sample.event.pointerId = kPointerId;
    sample.event.pointerType = pointerType;
    sample.event.buttons = buttons;
    sample.event.timeStamp =
        HighResTimeStamp::fromDOMHighResTimeStamp(++milliseconds_);
    sample.event.clientPoint = {
        .x = static_cast<Float>(milliseconds_), .y = 20};
    sample.event.screenPoint = sample.event.clientPoint;
    sample.target = families_[view];
    sample.targetPoint = sample.event.clientPoint;
    sample.isDirect = pointerType == "touch";
    sample.canHover = !sample.isDirect;
    return sample;
  }

  void submit(PointerSample sample) {
    backend_->handleSample(std::move(sample));
  }

  void runJavaScript() {
    eventBeat_->induce();
  }

  /*
   * Lets JavaScript handle the events that wait, and returns them.
   */
  Events hearEvents() {
    auto events = Events{};
    handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
      events.push_back(describe(type, event));
    };
    runJavaScript();
    return events;
  }

  /*
   * The same with their pressure, and with the ones of their readings.
   */
  Events hearPressures() {
    auto events = Events{};
    handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
      auto description = describe(type, event) + ":";
      auto add = [&](const W3CPointerEvent& item) {
        auto percent = static_cast<int>(item.pressure * 100);
        description += " " + std::to_string(percent) + "%";
      };
      add(event);
      std::ranges::for_each(event.coalescedEvents, add);
      std::ranges::for_each(event.predictedEvents, add);
      events.push_back(description);
    };
    runJavaScript();
    return events;
  }

  static std::string describe(
      const std::string& type,
      const W3CPointerEvent& event) {
    return type.substr(3) + " " +
        std::to_string(event.target->getTag() - kSurfaceId) +
        (event.isForDocument ? " (document)" : "");
  }

  static std::string describeButtons(
      const std::string& type,
      const W3CPointerEvent& event) {
    return describe(type, event) + ": " + std::to_string(event.button) +
        " of " + std::to_string(event.buttons);
  }

  std::shared_ptr<ContextContainer> contextContainer_{
      std::make_shared<ContextContainer>()};
  std::shared_ptr<UIManager> uiManager_{std::make_shared<UIManager>(
      [](std::function<void(jsi::Runtime&)>&& /*callback*/) {},
      contextContainer_)};
  std::unique_ptr<jsi::Runtime> runtime_{hermes::makeHermesRuntime()};
  RuntimeScheduler runtimeScheduler_{
      [this](std::function<void(jsi::Runtime&)>&& callback) {
        callback(*runtime_);
      },
      HighResTimeStamp::now,
      [this](jsi::Runtime& /*runtime*/, jsi::JSError& error) {
        errors_.push_back(error.getMessage());
      }};
  ViewComponentDescriptor componentDescriptor_{ComponentDescriptorParameters{
      .eventDispatcher = {},
      .contextContainer = contextContainer_,
      .flavor = nullptr}};
  TestEventBeat* eventBeat_{nullptr};
  std::shared_ptr<EventDispatcher> eventDispatcher_;
  std::shared_ptr<PointerEventsBackend> backend_;

  std::vector<int> parents_;
  std::vector<bool> removed_;
  std::vector<PointerTarget> families_;
  double milliseconds_{0};

  std::function<void(const std::string& type, const W3CPointerEvent& event)>
      handler_;
  Events nativeEvents_;
  int queueEntryCount_{0};
  std::vector<std::string> errors_;
};

TEST_F(PointerEventsBackendTest, derivesTheEventsOfATap) {
  startSurface({0, 1});
  submit(makeSample(2, 1, "touch"));
  submit(makeSample(2, 0, "touch"));

  auto expected = Events{
      "PointerOver 2",
      "PointerEnter 0",
      "PointerEnter 1",
      "PointerEnter 2",
      "PointerDown 2",
      "GotPointerCapture 2",
      "PointerUp 2",
      "LostPointerCapture 2",
      "Click 2",
      "PointerOut 2",
      "PointerLeave 2",
      "PointerLeave 1",
      "PointerLeave 0"};
  EXPECT_EQ(nativeEvents_, expected);
  EXPECT_EQ(hearEvents(), expected);
}

TEST_F(PointerEventsBackendTest, tellsNativeListenersBeforeJavaScript) {
  startSurface({0, 0});
  submit(makeSample(1, 0));
  hearEvents();
  nativeEvents_.clear();

  submit(makeSample(2, 0));
  submit(makeSample(2, 0));
  EXPECT_EQ(
      nativeEvents_,
      (Events{
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2",
          "PointerMove 2",
          "PointerMove 2"}));
}

TEST_F(PointerEventsBackendTest, tellsNativeListenersWhichEventsAreDiscrete) {
  startSurface({0});
  auto discreteEvents = Events{};
  auto listener =
      std::make_shared<const EventListener>([&](const RawEvent& event) {
        if (event.category == RawEvent::Category::Discrete) {
          discreteEvents.push_back(event.type);
        } else {
          EXPECT_EQ(event.category, RawEvent::Category::Continuous);
        }
        return false;
      });
  eventDispatcher_->addListener(listener);
  submit(makeSample(1, 1));
  submit(makeSample(1, 1));
  submit(makeSample(1, 0));
  eventDispatcher_->removeListener(listener);
  EXPECT_EQ(
      discreteEvents, (Events{"topPointerDown", "topPointerUp", "topClick"}));
}

/*
 * JavaScript hears what a browser sends, also when everything after the press
 * has happened already. For native listeners the capture begins with the next
 * sample.
 */
TEST_F(PointerEventsBackendTest, derivesAgainAfterALateCapture) {
  startSurface({0, 0});
  submit(makeSample(1, 1));
  submit(makeSample(1, 1));
  submit(makeSample(1, 0));

  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describe(type, event));
    if (type == "topPointerDown") {
      EXPECT_EQ(
          backend_->setPointerCapture(kPointerId, families_[2]),
          PointerEventsBackend::CaptureResult::Success);
      EXPECT_TRUE(backend_->hasPointerCapture(kPointerId, families_[2]));
    }
  };
  runJavaScript();
  EXPECT_EQ(
      events,
      (Events{
          "PointerOver 1",
          "PointerEnter 0",
          "PointerEnter 1",
          "PointerDown 1",
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2",
          "GotPointerCapture 2",
          "PointerMove 2",
          "PointerUp 2",
          "LostPointerCapture 2",
          "Click 2",
          "PointerOut 2",
          "PointerLeave 2",
          "PointerOver 1",
          "PointerEnter 1"}));
  EXPECT_EQ(
      nativeEvents_,
      (Events{
          "PointerOver 1",
          "PointerEnter 0",
          "PointerEnter 1",
          "PointerDown 1",
          "PointerMove 1",
          "PointerUp 1",
          "Click 1"}));
}

TEST_F(PointerEventsBackendTest, tellsNativeListenersOfALateCapture) {
  startSurface({0, 0});
  submit(makeSample(1, 1));
  submit(makeSample(1, 1));
  handler_ = [&](const std::string& type, const W3CPointerEvent& /*event*/) {
    if (type == "topPointerDown") {
      backend_->setPointerCapture(kPointerId, families_[2]);
    }
  };
  runJavaScript();
  nativeEvents_.clear();

  submit(makeSample(1, 1));
  EXPECT_EQ(
      nativeEvents_,
      (Events{
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2",
          "GotPointerCapture 2",
          "PointerMove 2"}));
  // JavaScript has heard the capture already.
  EXPECT_EQ(hearEvents(), (Events{"PointerMove 2"}));
}

/*
 * A handler can capture the pointer when it arrives with another button. That
 * press still goes to what is under the pointer, like in Chrome.
 */
TEST_F(PointerEventsBackendTest, capturesAfterWhatTheSampleDoes) {
  startSurface({0, 0, 0});
  submit(makeSample(1, 1));
  hearEvents();

  submit(makeSample(2, 5));
  submit(makeSample(2, 5));
  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describe(type, event));
    if (type == "topPointerOver") {
      backend_->setPointerCapture(kPointerId, families_[3]);
    }
  };
  runJavaScript();
  EXPECT_EQ(
      events,
      (Events{
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2",
          "PointerMove 2",
          "PointerOut 2",
          "PointerLeave 2",
          "PointerOver 3",
          "PointerEnter 3",
          "GotPointerCapture 3",
          "PointerMove 3"}));
}

/*
 * A platform does not have to find what is under a pointer that is captured,
 * unless JavaScript can still end the capture before it hears what follows.
 */
TEST_F(PointerEventsBackendTest, knowsWhetherItNeedsATarget) {
  auto needsTarget = [&](int buttons) {
    return backend_->needsTarget(kPointerId, buttons);
  };
  startSurface({0, 0});
  EXPECT_TRUE(needsTarget(0));
  submit(makeSample(1, 0));
  submit(makeSample(1, 1));
  hearEvents();
  EXPECT_TRUE(needsTarget(1));

  EXPECT_EQ(
      backend_->setPointerCapture(kPointerId, families_[2]),
      PointerEventsBackend::CaptureResult::Success);
  EXPECT_FALSE(needsTarget(1));
  // Another button can end the capture, or press what is under the pointer.
  EXPECT_TRUE(needsTarget(0));
  EXPECT_TRUE(needsTarget(3));
  auto sample = makeSample(1, 1);
  sample.isTargetKnown = false;
  submit(sample);
  EXPECT_TRUE(needsTarget(1));
  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describe(type, event));
    EXPECT_TRUE(needsTarget(1));
  };
  runJavaScript();
  EXPECT_EQ(
      events,
      (Events{
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2",
          "GotPointerCapture 2",
          "PointerMove 2"}));
  EXPECT_FALSE(needsTarget(1));

  // The capture is lost with the node.
  remove(2);
  EXPECT_TRUE(needsTarget(1));
  submit(makeSample(1, 1));
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "LostPointerCapture 0 (document)",
          "PointerOver 1",
          "PointerEnter 1",
          "PointerMove 1"}));
}

/*
 * A timer or a commit can end a capture after the platform did not look for
 * what is under the pointer.
 */
TEST_F(PointerEventsBackendTest, waitsForTheNextSampleWhenACaptureHasEnded) {
  auto release = [&] {
    EXPECT_EQ(
        backend_->releasePointerCapture(kPointerId, families_[1]),
        PointerEventsBackend::CaptureResult::Success);
  };
  auto moveWithoutTarget = [&] {
    auto sample = makeSample(1, 1, "touch");
    sample.isTargetKnown = false;
    submit(sample);
  };
  auto startDrag = [&] {
    startSurface({0, 0});
    submit(makeSample(1, 1, "touch"));
    submit(makeSample(1, 1, "touch"));
    hearEvents();
    nativeEvents_.clear();
    EXPECT_FALSE(backend_->needsTarget(kPointerId, 1));
  };
  auto moveToSecond = Events{
      "LostPointerCapture 1",
      "PointerOut 1",
      "PointerLeave 1",
      "PointerOver 2",
      "PointerEnter 2",
      "PointerMove 2"};

  // Before the sample arrives.
  startDrag();
  release();
  moveWithoutTarget();
  EXPECT_EQ(nativeEvents_, Events{});
  EXPECT_EQ(hearEvents(), Events{});
  submit(makeSample(2, 1, "touch"));
  EXPECT_EQ(nativeEvents_, moveToSecond);
  EXPECT_EQ(hearEvents(), moveToSecond);

  // While it waits.
  startDrag();
  moveWithoutTarget();
  EXPECT_EQ(nativeEvents_, Events{"PointerMove 1"});
  release();
  EXPECT_EQ(hearEvents(), Events{});
  submit(makeSample(2, 1, "touch"));
  EXPECT_EQ(hearEvents(), moveToSecond);

  // JavaScript can capture the pointer again before it gets there.
  startDrag();
  moveWithoutTarget();
  release();
  moveWithoutTarget();
  EXPECT_EQ(
      backend_->setPointerCapture(kPointerId, families_[1]),
      PointerEventsBackend::CaptureResult::Success);
  EXPECT_EQ(hearEvents(), (Events{"PointerMove 1", "PointerMove 1"}));

  // The next sample can be the release.
  startDrag();
  moveWithoutTarget();
  release();
  submit(makeSample(2, 0, "touch"));
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "LostPointerCapture 1",
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2",
          "PointerUp 2",
          "Click 0",
          "PointerOut 2",
          "PointerLeave 2",
          "PointerLeave 0"}));

  // A commit removes the node that captured the pointer.
  startDrag();
  moveWithoutTarget();
  remove(1);
  EXPECT_EQ(hearEvents(), Events{});
  submit(makeSample(2, 1, "touch"));
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "LostPointerCapture 0 (document)",
          "PointerOver 2",
          "PointerEnter 2",
          "PointerMove 2"}));
}

/*
 * The backend remembers what the last samples were about.
 */
TEST_F(PointerEventsBackendTest, doesNotKeepARemovedNodeAlive) {
  startSurface({0, 0});
  submit(makeSample(1, 1, "touch"));
  submit(makeSample(1, 1, "touch"));
  submit(makeSample(1, 0, "touch"));
  hearEvents();
  auto node = std::weak_ptr(families_[1]);
  remove(1);
  families_[1] = nullptr;
  EXPECT_TRUE(node.expired());
}

/*
 * A platform cancels a pointer because something else uses it. So it can say
 * anything about what is under it.
 */
TEST_F(PointerEventsBackendTest, cancelsAPointerWhereItWas) {
  startSurface({0, 0});
  // The second one only hovers.
  for (const auto& [target, buttons] :
       {std::pair{families_[2], 1}, std::pair{PointerTarget{}, 0}}) {
    submit(makeSample(1, buttons));
    hearEvents();
    auto sample = makeSample(1, 0);
    sample.target = target;
    sample.isCancelled = true;
    submit(sample);
    EXPECT_EQ(
        hearEvents(),
        (Events{
            "PointerCancel 1",
            "PointerOut 1",
            "PointerLeave 1",
            "PointerLeave 0"}));
  }
}

TEST_F(PointerEventsBackendTest, neverLosesTheEndOfAPress) {
  startSurface({0, 1});
  submit(makeSample(2, 1));
  submit(makeSample(2, 0));

  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describe(type, event));
    if (type == "topPointerDown") {
      remove(2);
    }
  };
  runJavaScript();
  EXPECT_EQ(
      events,
      (Events{
          "PointerOver 2",
          "PointerEnter 0",
          "PointerEnter 1",
          "PointerEnter 2",
          "PointerDown 2",
          "PointerOver 1",
          "PointerUp 1"}));
}

/*
 * A platform can find a view that is not in the tree any more.
 */
TEST_F(PointerEventsBackendTest, sendsToWhatIsLeftAroundARemovedView) {
  startSurface({0, 1, 0});
  // Not what is flattened at that point.
  setFrame(
      3,
      {.origin = {.x = 0, .y = 0}, .size = {.width = 500, .height = 500}},
      /* isFlattened */ true);
  auto sample = makeSample(2, 0);
  remove(2);
  submit(sample);
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "PointerOver 1",
          "PointerEnter 0",
          "PointerEnter 1",
          "PointerMove 1"}));
}

/*
 * These events were one step until the handler ran.
 */
TEST_F(PointerEventsBackendTest, sendsNothingToANodeThatAHandlerRemoved) {
  startSurface({0, 0});
  submit(makeSample(1, 0));
  hearEvents();

  submit(makeSample(2, 0));
  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(
        describe(type, event) +
        (event.relatedTarget == families_[2] ? " to 2" : ""));
    remove(2);
  };
  runJavaScript();
  EXPECT_EQ(events, (Events{"PointerOut 1 to 2", "PointerLeave 1"}));
}

TEST_F(PointerEventsBackendTest, mergesTheMovesThatWait) {
  startSurface({0});
  submit(makeSample(1, 0));
  hearEvents();

  for (auto index = 0; index < 3; index++) {
    auto sample = makeSample(1, 0);
    sample.event.predictedEvents = {sample.event};
    submit(sample);
    // A pointer that rests does not keep them apart.
    submit(sample);
  }
  auto count = 0;
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    count++;
    EXPECT_EQ(type, "topPointerMove");
    EXPECT_EQ(event.movement, (Point{.x = 3, .y = 0}));
    EXPECT_EQ(event.predictedEvents.size(), 1);
    ASSERT_EQ(event.coalescedEvents.size(), 3);
    for (const auto& item : event.coalescedEvents) {
      EXPECT_EQ(item.movement, (Point{.x = 1, .y = 0}));
      EXPECT_TRUE(item.predictedEvents.empty());
    }
    EXPECT_EQ(event.coalescedEvents.back().clientPoint, event.clientPoint);
  };
  runJavaScript();
  EXPECT_EQ(count, 1);
}

/*
 * A move is the only event that stands for others.
 */
TEST_F(PointerEventsBackendTest, givesOnlyMovesTheirReadings) {
  startSurface({0}, /* ignoredEvents */ {});
  auto submitWithReadings = [&](int buttons, bool isCancelled = false) {
    auto readings = std::vector<W3CPointerEvent>{
        makeSample(1, buttons).event, makeSample(1, buttons).event};
    auto sample = makeSample(1, buttons);
    readings.push_back(sample.event);
    sample.event.coalescedEvents = std::move(readings);
    sample.event.predictedEvents = {makeSample(1, buttons).event};
    sample.isCancelled = isCancelled;
    submit(std::move(sample));
  };
  auto moveCount = 0;
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    auto hasPrediction = type == "topPointerMove";
    auto isMove = hasPrediction || type == "topPointerRawUpdate";
    moveCount += isMove ? 1 : 0;
    EXPECT_EQ(event.coalescedEvents.size(), isMove ? 3 : 0) << type;
    EXPECT_EQ(event.predictedEvents.size(), hasPrediction ? 1 : 0) << type;
    EXPECT_EQ(event.movement == Point{}, !isMove) << type;
    for (const auto& items : {event.coalescedEvents, event.predictedEvents}) {
      for (const auto& item : items) {
        EXPECT_EQ(item.button, event.button) << type;
        EXPECT_EQ(item.target, event.target) << type;
      }
    }
  };
  for (auto buttons : {0, 1, 1, 0, 1, 1}) {
    submitWithReadings(buttons);
    runJavaScript();
  }
  submitWithReadings(0, /* isCancelled */ true);
  runJavaScript();
  EXPECT_EQ(moveCount, 6);
}

/*
 * An event of another kind can be in the queue between two samples.
 */
TEST_F(PointerEventsBackendTest, keepsItsPlacesInTheQueue) {
  startSurface({0});
  submit(makeSample(1, 0));
  hearEvents();
  queueEntryCount_ = 0;
  submit(makeSample(1, 1));
  submit(makeSample(1, 0));
  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(
        std::to_string(queueEntryCount_) + ": " + describe(type, event));
  };
  runJavaScript();
  EXPECT_EQ(
      events, (Events{"1: PointerDown 1", "2: PointerUp 1", "2: Click 1"}));
}

/*
 * JavaScript can collect a component that it no longer uses.
 */
TEST_F(PointerEventsBackendTest, holdsAComponentOnlyWhileItsHandlersRun) {
  startSurface({0});
  auto isHeld = [&] {
    auto target = families_[1]->getEventEmitter()->getEventTarget();
    return !target->getInstanceHandle(*runtime_).isNull();
  };
  submit(makeSample(1, 1));
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    EXPECT_EQ(isHeld(), event.target == families_[1]);
    throw std::runtime_error(type);
  };
  runJavaScript();
  EXPECT_FALSE(errors_.empty());
  EXPECT_FALSE(isHeld());
}

TEST_F(PointerEventsBackendTest, keepsTheQueueShortWhenJavaScriptIsBlocked) {
  startSurface({0, 0});
  for (auto index = 0; index < 10'000; index++) {
    submit(makeSample(1 + index % 2, 0));
  }
  nativeEvents_.clear();
  auto events = hearEvents();
  EXPECT_LT(events.size(), 200);
  EXPECT_EQ(events.back(), "PointerMove 2");
}

TEST_F(PointerEventsBackendTest, sendsAllEventsWhenAHandlerThrows) {
  startSurface({0});
  submit(makeSample(1, 1));
  submit(makeSample(1, 0));

  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describe(type, event));
    throw std::runtime_error(type);
  };
  runJavaScript();
  runJavaScript();
  ASSERT_FALSE(errors_.empty());
  EXPECT_THAT(errors_[0], ::testing::HasSubstr("topPointerOver"));
  EXPECT_EQ(
      events,
      (Events{
          "PointerOver 1",
          "PointerEnter 0",
          "PointerEnter 1",
          "PointerDown 1",
          "PointerUp 1",
          "Click 1"}));
}

TEST_F(PointerEventsBackendTest, queuesNothingThatNobodyHears) {
  startSurface({0}, {"topPointerRawUpdate", "topPointerMove"});
  submit(makeSample(1, 0));
  hearEvents();
  EXPECT_EQ(queueEntryCount_, 1);
  nativeEvents_.clear();

  submit(makeSample(1, 0));
  EXPECT_EQ(nativeEvents_, (Events{"PointerMove 1"}));
  EXPECT_EQ(hearEvents(), Events{});
  EXPECT_EQ(queueEntryCount_, 1);

  submit(makeSample(1, 1));
  EXPECT_EQ(hearEvents(), (Events{"PointerDown 1"}));
}

/*
 * A platform finds the view around flattened ones. The backend keeps what it
 * found there, so this moves in small steps between many borders, and compares
 * it with a search of the whole tree at every point.
 */
TEST_F(PointerEventsBackendTest, findsFlattenedViewsAtEveryPoint) {
  constexpr auto kViews = 8;
  auto random = std::mt19937{1};
  auto pick = [&](int max) {
    return static_cast<int>(random() % static_cast<unsigned>(max));
  };
  auto frames = std::vector<Rect>(kViews + 1);
  auto isFlattened = std::vector<bool>(kViews + 1);
  auto layOut = [&](int view) {
    frames[view] = {
        .origin =
            {.x = static_cast<Float>(pick(20)),
             .y = static_cast<Float>(pick(20))},
        .size = {
            .width = static_cast<Float>(pick(30)),
            .height = static_cast<Float>(pick(30))}};
    // The platform finds the first one.
    isFlattened[view] = view > 1 && pick(5) != 0;
    setFrame(view, frames[view], isFlattened[view]);
  };
  auto isInside = [](const Rect& frame, Point point) {
    return point.x >= frame.getMinX() && point.x < frame.getMaxX() &&
        point.y >= frame.getMinY() && point.y < frame.getMaxY();
  };
  std::function<int(int, Point)> findDeepest = [&](int parent, Point point) {
    // The last child is on top.
    for (auto view = kViews; view > parent; view--) {
      if (parents_[view] == parent && isFlattened[view]) {
        auto deepest = findDeepest(view, point - frames[view].origin);
        if (deepest != view || isInside(frames[view], point)) {
          return deepest;
        }
      }
    }
    return parent;
  };

  auto foundCounts = std::vector<int>(kViews + 1);
  for (auto round = 0; round < 60; round++) {
    auto parents = std::vector<int>{0};
    for (auto view = 2; view <= kViews; view++) {
      parents.push_back(1 + pick(view - 1));
    }
    startSurface(parents);
    for (auto view = 1; view <= kViews; view++) {
      layOut(view);
    }
    auto point = Point{.x = 20, .y = 20};
    for (auto step = 0; step < 200; step++) {
      if (pick(50) == 0) {
        layOut(1 + pick(kViews));
      }
      // Half steps, to be on the borders and next to them.
      point +=
          {.x = static_cast<Float>(pick(5) - 2) / 2,
           .y = static_cast<Float>(pick(5) - 2) / 2};
      auto sample = makeSample(1, 0);
      sample.targetPoint = point;
      nativeEvents_.clear();
      submit(sample);
      auto expected = findDeepest(1, point);
      foundCounts[expected]++;
      ASSERT_EQ(
          nativeEvents_.back(), "PointerMove " + std::to_string(expected));
    }
  }
  EXPECT_THAT(
      foundCounts, ::testing::Contains(::testing::Gt(200)).Times(kViews));
}

/*
 * A platform never finds a view that takes no events. A flattened one is the
 * backend's to leave out.
 */
TEST_F(PointerEventsBackendTest, findsOnlyFlattenedViewsThatTakeEvents) {
  startSurface({0, 1, 2});
  auto findTargets = [&](PointerEventsMode outer,
                         PointerEventsMode middle,
                         yoga::Display display = yoga::Display::Flex) {
    auto outerProps = std::make_shared<ViewShadowNodeProps>();
    outerProps->pointerEvents = outer;
    auto middleProps = std::make_shared<ViewShadowNodeProps>();
    middleProps->pointerEvents = middle;
    middleProps->yogaStyle.setDisplay(display);
    auto size = Size{.width = 100, .height = 100};
    setFrame(1, {.size = size}, /* isFlattened */ false, outerProps);
    setFrame(2, {.size = size}, /* isFlattened */ true, middleProps);
    size.width = 50;
    setFrame(3, {.size = size}, /* isFlattened */ true);

    auto targets = std::string{};
    for (auto x : {25, 75}) {
      auto sample = makeSample(1, 0);
      sample.targetPoint = {.x = static_cast<Float>(x), .y = 50};
      submit(sample);
      targets += nativeEvents_.back() + ". ";
    }
    return targets;
  };
  using enum PointerEventsMode;
  EXPECT_EQ(findTargets(Auto, Auto), "PointerMove 3. PointerMove 2. ");
  EXPECT_EQ(findTargets(Auto, BoxNone), "PointerMove 3. PointerMove 1. ");
  EXPECT_EQ(findTargets(BoxOnly, Auto), "PointerMove 1. PointerMove 1. ");
  // These views are never flattened.
  auto none = "PointerMove 1. PointerMove 1. ";
  EXPECT_EQ(findTargets(Auto, None), none);
  EXPECT_EQ(findTargets(Auto, BoxOnly), none);
  EXPECT_EQ(findTargets(Auto, Auto, yoga::Display::None), none);
}

TEST_F(PointerEventsBackendTest, hearsOfANewListener) {
  startSurface({0, 0, 0}, getEventNames());
  submit(makeSample(1, 0));
  submit(makeSample(1, 0));
  runJavaScript();
  EXPECT_EQ(queueEntryCount_, 0);

  backend_->addEventListener(families_[2], "topPointerMove");
  submit(makeSample(1, 0));
  EXPECT_EQ(hearEvents(), Events{});
  submit(makeSample(2, 0));
  EXPECT_EQ(hearEvents(), Events{"PointerMove 2"});
  submit(makeSample(1, 0));
  EXPECT_EQ(hearEvents(), Events{});

  backend_->addEventListener(families_[1], "topPointerMove");
  submit(makeSample(1, 0));
  EXPECT_EQ(hearEvents(), Events{"PointerMove 1"});
  submit(makeSample(3, 0));
  EXPECT_EQ(hearEvents(), Events{});

  backend_->addEventListener(nullptr, "topPointerMove");
  submit(makeSample(3, 0));
  EXPECT_EQ(hearEvents(), Events{"PointerMove 3"});

  // Native code hears of every move, and of the other event for a move only
  // when something listens to it.
  EXPECT_EQ(nativeEvents_.back(), "PointerMove 3");
  EXPECT_THAT(
      nativeEvents_, ::testing::Not(::testing::Contains("PointerRawUpdate 3")));
  backend_->addEventListener(families_[3], "topPointerRawUpdate");
  nativeEvents_.clear();
  submit(makeSample(3, 0));
  EXPECT_EQ(nativeEvents_, (Events{"PointerRawUpdate 3", "PointerMove 3"}));
}

/*
 * `pointerenter` does not bubble. An ancestor hears of the one of a descendant
 * only in the capture phase.
 */
TEST_F(PointerEventsBackendTest, sendsEnterOnlyWhereItIsHeard) {
  startSurface({0, 1}, getEventNames());
  auto listen = [&](ViewEvents::Offset event) {
    auto props = std::make_shared<ViewShadowNodeProps>();
    props->events[event] = true;
    setProps(1, props);
  };
  listen(ViewEvents::Offset::PointerEnter);
  submit(makeSample(2, 0));
  EXPECT_EQ(hearEvents(), (Events{"PointerEnter 1"}));

  listen(ViewEvents::Offset::PointerEnterCapture);
  submit(makeSample(0, 0));
  submit(makeSample(2, 0));
  EXPECT_EQ(hearEvents(), (Events{"PointerEnter 1", "PointerEnter 2"}));
}

/*
 * Its props do not tell native code what it listens to.
 */
TEST_F(PointerEventsBackendTest, sendsEveryEventOfATextInAText) {
  startSurface({0}, getEventNames());
  auto descriptor =
      ConcreteComponentDescriptor<TextShadowNode>{ComponentDescriptorParameters{
          .eventDispatcher = {},
          .contextContainer = contextContainer_,
          .flavor = nullptr}};
  auto family = descriptor.createFamily(
      {.tag = getTag(2),
       .surfaceId = kSurfaceId,
       .instanceHandle = std::make_shared<InstanceHandle>(
           *runtime_, jsi::Object(*runtime_), getTag(2))});
  families_.push_back(family);
  parents_.push_back(1);
  removed_.push_back(false);
  auto text = descriptor.createShadowNode(
      {.props = TextShadowNode::defaultSharedProps()}, family);
  uiManager_->getShadowTreeRegistry().visit(
      kSurfaceId, [&](const ShadowTree& shadowTree) {
        shadowTree.commit(
            [&](const RootShadowNode& root) {
              return std::static_pointer_cast<RootShadowNode>(
                  root.cloneTree(*families_[1], [&](const ShadowNode& node) {
                    return node.clone(
                        {.children = std::make_shared<const std::vector<
                             std::shared_ptr<const ShadowNode>>>(1, text)});
                  }));
            },
            {});
      });

  submit(makeSample(2, 0));
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "PointerOver 2",
          "PointerEnter 2",
          "PointerRawUpdate 2",
          "PointerMove 2"}));
}

/*
 * There is an event for each button, as if they had changed one after the
 * other.
 */
TEST_F(PointerEventsBackendTest, changesSeveralButtonsInOneSample) {
  constexpr auto kUnknownButton = 64;
  startSurface({0});
  submit(makeSample(1, 0));
  hearEvents();
  submit(makeSample(1, 3));
  submit(makeSample(1, kUnknownButton));
  submit(makeSample(1, kUnknownButton));
  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describeButtons(type, event));
  };
  runJavaScript();
  EXPECT_EQ(
      events,
      (Events{
          "PointerDown 1: 0 of 1",
          "PointerMove 1: 2 of 3",
          "ContextMenu 1: 2 of 3",
          "PointerMove 1: 2 of 1",
          "AuxClick 1: 2 of 1",
          "PointerUp 1: 0 of 0",
          "Click 1: 0 of 0",
          "PointerMove 1: -1 of 0"}));
}

TEST_F(PointerEventsBackendTest, hasAPressureUntilTheLastButtonIsReleased) {
  startSurface({0});
  submit(makeSample(1, 3));
  hearEvents();
  auto sample = makeSample(1, 0);
  sample.event.coalescedEvents = {sample.event};
  sample.event.predictedEvents = {sample.event};
  submit(sample);
  EXPECT_EQ(
      hearPressures(),
      (Events{
          "PointerMove 1: 50% 50% 50%",
          "AuxClick 1: 0%",
          "PointerUp 1: 0%",
          "Click 1: 0%"}));
}

/*
 * `pointercancel` has the values of the event before it.
 */
TEST_F(PointerEventsBackendTest, hasAPressureUntilItIsCancelled) {
  startSurface({0});
  submit(makeSample(1, 0, "pen"));
  hearEvents();
  auto sample = makeSample(1, 1, "pen");
  sample.event.pressure = 0.25;
  submit(sample);
  sample = makeSample(1, 0, "pen");
  sample.isCancelled = true;
  submit(sample);
  EXPECT_EQ(
      hearPressures(),
      (Events{
          "PointerDown 1: 25%",
          "PointerCancel 1: 25%",
          "PointerOut 1: 0%",
          "PointerLeave 1: 0%",
          "PointerLeave 0: 0%"}));
}

/*
 * It has a button of its own, but what it touches is clicked.
 */
TEST_F(PointerEventsBackendTest, clicksWithAnEraser) {
  startSurface({0});
  submit(makeSample(1, 0, "pen"));
  hearEvents();
  submit(makeSample(1, 32, "pen"));
  submit(makeSample(1, 0, "pen"));
  auto events = Events{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    events.push_back(describeButtons(type, event));
  };
  runJavaScript();
  EXPECT_EQ(
      events,
      (Events{
          "PointerDown 1: 5 of 32", "PointerUp 1: 5 of 0", "Click 1: 0 of 0"}));
}

TEST_F(PointerEventsBackendTest, clicksWithTheModifierKeysOfTheRelease) {
  startSurface({0});
  using Key = bool W3CPointerEvent::*;
  auto keys = std::array<Key, 4>{
      &W3CPointerEvent::ctrlKey,
      &W3CPointerEvent::shiftKey,
      &W3CPointerEvent::altKey,
      &W3CPointerEvent::metaKey};
  for (auto pressedKey : keys) {
    submit(makeSample(1, 1));
    auto sample = makeSample(1, 0);
    sample.event.*pressedKey = true;
    submit(sample);
    auto clickCount = 0;
    handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
      if (type == "topClick") {
        clickCount++;
        for (auto key : keys) {
          EXPECT_EQ(event.*key, key == pressedKey);
        }
      }
    };
    runJavaScript();
    EXPECT_EQ(clickCount, 1);
  }
}

TEST_F(PointerEventsBackendTest, countsTheClicksOfEachButton) {
  startSurface({0});
  auto getClicks = [&](const std::vector<int>& buttons,
                       const std::string& pointerType) {
    for (auto item : buttons) {
      auto sample = makeSample(1, item, pointerType);
      sample.event.pointerId = static_cast<int>(pointerType.size());
      submit(std::move(sample));
    }
    auto clicks = Events{};
    handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
      if (event.detail != 0) {
        clicks.push_back(type.substr(3) + " " + std::to_string(event.detail));
      }
    };
    runJavaScript();
    return clicks;
  };
  EXPECT_EQ(getClicks({1, 0, 1, 0}, "mouse"), (Events{"Click 1", "Click 2"}));
  EXPECT_EQ(getClicks({1, 0}, "pen"), (Events{"Click 1"}));
  EXPECT_EQ(
      getClicks({1, 0, 1, 3, 1, 3, 1, 0}, "mouse"),
      (Events{"Click 1", "AuxClick 1", "AuxClick 2", "Click 2"}));
}

TEST_F(PointerEventsBackendTest, doesNotClickAfterADragWithAnotherButton) {
  startSurface({0});
  submit(makeSample(1, 1, "touch"));
  milliseconds_ += 100;
  for (auto buttons : {1, 3, 1, 0}) {
    submit(makeSample(1, buttons, "touch"));
  }
  auto events = hearEvents();
  EXPECT_EQ(std::ranges::count(events, "AuxClick 1"), 1);
  EXPECT_EQ(std::ranges::count(events, "Click 1"), 0);
}

TEST_F(PointerEventsBackendTest, clicksWithAMouseWhileAFingerDrags) {
  startSurface({0, 0});
  auto touch = [&](int buttons) {
    auto sample = makeSample(2, buttons, "touch");
    sample.event.pointerId = kPointerId + 1;
    sample.event.clientPoint.y = static_cast<Float>(100 * milliseconds_);
    return sample;
  };
  submit(touch(1));
  submit(makeSample(1, 1));
  submit(touch(1));
  submit(makeSample(1, 0));
  submit(touch(0));
  auto events = hearEvents();
  EXPECT_EQ(std::ranges::count(events, "Click 1"), 1);
  EXPECT_EQ(std::ranges::count(events, "Click 2"), 0);
}

TEST_F(PointerEventsBackendTest, doesNotMoveToTheFirstPlace) {
  startSurface({0});
  auto movements = std::vector<Float>{};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    if (type == "topPointerMove") {
      movements.push_back(event.movement.x);
    }
  };
  auto moveTo = [&](Float x, bool isInSurface) {
    auto sample = makeSample(1, 0);
    sample.event.clientPoint.x = x;
    sample.event.screenPoint.x = x;
    if (!isInSurface) {
      sample.target = nullptr;
    }
    submit(std::move(sample));
    runJavaScript();
  };
  moveTo(100, true);
  moveTo(110, true);
  moveTo(900, false);
  moveTo(300, true);
  moveTo(305, true);
  EXPECT_EQ(movements, (std::vector<Float>{0, 10, 0, 5}));
}

/*
 * A pointer moves when it moves on the screen.
 */
TEST_F(PointerEventsBackendTest, restsWhileItsWindowMoves) {
  startSurface({0, 0});
  auto sample = makeSample(1, 0);
  submit(sample);
  hearEvents();

  sample.event.clientPoint.x += 100;
  sample.target = families_[2];
  submit(sample);
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "PointerOut 1",
          "PointerLeave 1",
          "PointerOver 2",
          "PointerEnter 2"}));
}

/*
 * https://www.w3.org/TR/pointerevents3/#the-pointermove-event
 */
TEST_F(PointerEventsBackendTest, movesWithEveryMeasurement) {
  startSurface({0});
  auto sample = makeSample(1, 1, "pen");
  sample.event.pressure = 0.5;
  submit(sample);
  hearEvents();
  auto expectMove = [&] {
    submit(sample);
    EXPECT_EQ(hearEvents(), (Events{"PointerMove 1"}));
    submit(sample);
    EXPECT_EQ(hearEvents(), Events{});
  };
  using Field = Float W3CPointerEvent::*;
  for (auto field :
       {Field{&W3CPointerEvent::width},
        Field{&W3CPointerEvent::height},
        Field{&W3CPointerEvent::pressure},
        Field{&W3CPointerEvent::tangentialPressure},
        Field{&W3CPointerEvent::altitudeAngle},
        Field{&W3CPointerEvent::azimuthAngle}}) {
    sample.event.*field += static_cast<Float>(0.25);
    expectMove();
  }
  sample.event.twist = 90;
  expectMove();

  // There and back.
  sample.event.coalescedEvents = {makeSample(1, 1, "pen").event, sample.event};
  submit(sample);
  EXPECT_EQ(hearEvents(), (Events{"PointerMove 1"}));
}

/*
 * A platform can be late with the end of a press, and a mouse can be outside of
 * all surfaces.
 */
TEST_F(PointerEventsBackendTest, knowsNoPointerThatIsNowhere) {
  startSurface({0});
  submit(makeSample(1, 0, "touch"));
  auto cancelled = makeSample(1, 0);
  cancelled.isCancelled = true;
  submit(cancelled);
  auto sample = makeSample(1, 0);
  sample.target = nullptr;
  submit(sample);
  EXPECT_EQ(nativeEvents_, Events{});
  EXPECT_EQ(hearEvents(), Events{});
  auto capture = [&] {
    return backend_->setPointerCapture(kPointerId, families_[1]);
  };
  EXPECT_EQ(capture(), PointerEventsBackend::CaptureResult::PointerNotFound);

  // A mouse that is pressed there exists, but no node can have it.
  sample.event.buttons = 1;
  submit(sample);
  EXPECT_EQ(hearEvents(), Events{});
  EXPECT_EQ(capture(), PointerEventsBackend::CaptureResult::Success);
  EXPECT_FALSE(backend_->hasPointerCapture(kPointerId, families_[1]));
  // A node that is not mounted.
  EXPECT_FALSE(backend_->hasPointerCapture(kPointerId, nullptr));

  // Nobody hears of that press either when the mouse was on the surface before.
  sample.event.buttons = 0;
  submit(sample);
  submit(makeSample(1, 0));
  hearEvents();
  sample.event.buttons = 1;
  submit(sample);
  EXPECT_EQ(
      hearEvents(),
      (Events{"PointerOut 1", "PointerLeave 1", "PointerLeave 0"}));

  // Nor of what it does there until it is back, and then it has no click.
  sample.event.buttons = 3;
  submit(sample);
  sample.event.clientPoint.x += 5;
  submit(sample);
  EXPECT_EQ(hearEvents(), Events{});
  submit(makeSample(1, 3));
  submit(makeSample(1, 0));
  EXPECT_EQ(
      hearEvents(),
      (Events{
          "PointerOver 1",
          "PointerEnter 0",
          "PointerEnter 1",
          "PointerMove 1",
          "PointerMove 1",
          "PointerUp 1"}));
}

/*
 * A platform may not hear of the mouse again when it is released outside.
 */
TEST_F(PointerEventsBackendTest, leavesTheSurfaceWithARelease) {
  startSurface({0});
  submit(makeSample(1, 1));
  auto sample = makeSample(1, 1);
  sample.target = nullptr;
  submit(sample);
  EXPECT_EQ(hearEvents().back(), "PointerMove 0");

  sample.event.buttons = 0;
  submit(sample);
  EXPECT_EQ(
      hearEvents(),
      (Events{"PointerUp 0", "Click 0", "PointerOut 0", "PointerLeave 0"}));
}

/*
 * Each finger that goes down can be another pointer.
 */
TEST_F(PointerEventsBackendTest, doesNotKeepThePointersThatAreGone) {
  startSurface({0});
  auto tap = [&](int pointerId) {
    submit(makeSample(1, 1, "touch"));
    auto sample = makeSample(1, 0, "touch");
    // Something that lives as long as what is known about the pointer.
    auto marker = componentDescriptor_.createFamily(
        {.tag = pointerId, .surfaceId = kSurfaceId, .instanceHandle = nullptr});
    sample.event.relatedTarget = marker;
    submit(std::move(sample));
    hearEvents();
    return std::weak_ptr(marker);
  };
  auto first = tap(100);
  tap(101);
  EXPECT_TRUE(first.expired());
}

TEST_F(PointerEventsBackendTest, givesAnimationsOnlyNumbersThatItHas) {
  auto event = W3CPointerEvent{};
  EXPECT_EQ(event.extractValue({"width"}), 1);
  EXPECT_EQ(event.extractValue({"pointerType"}), std::nullopt);
  EXPECT_EQ(event.extractValue({"width", "x"}), std::nullopt);
}

TEST_F(PointerEventsBackendTest, knowsWhereAPenPoints) {
  constexpr auto kPi = std::numbers::pi_v<Float>;
  startSurface({0});
  auto event = W3CPointerEvent{};
  handler_ = [&](const std::string& /*type*/, const W3CPointerEvent& payload) {
    event = payload;
  };
  auto hover = [&](Float altitudeAngle, Float azimuthAngle) {
    auto sample = makeSample(1, 0, "pen");
    sample.event.altitudeAngle = altitudeAngle;
    sample.event.azimuthAngle = azimuthAngle;
    submit(std::move(sample));
    runJavaScript();
  };
  hover(kPi / 3, kPi);
  EXPECT_EQ(event.azimuthAngle, kPi);
  EXPECT_EQ(event.tiltX, -30);
  EXPECT_EQ(event.tiltY, 0);

  // It lies flat. The angle is not exactly the one of the axis.
  hover(0, kPi);
  EXPECT_EQ(event.tiltX, -90);
  EXPECT_EQ(event.tiltY, 0);

  // "When the transducer is perfectly perpendicular to the surface
  // (altitudeAngle of π/2), the value MUST be 0."
  hover(kPi / 2, kPi);
  EXPECT_EQ(event.azimuthAngle, 0);
  EXPECT_EQ(event.tiltX, 0);
  EXPECT_EQ(event.tiltY, 0);
}

TEST_F(PointerEventsBackendTest, knowsTheNumberOfTouchPoints) {
  startSurface({});
  EXPECT_EQ(backend_->getMaxTouchPoints(), 0);
  backend_->setMaxTouchPoints(5);
  EXPECT_EQ(backend_->getMaxTouchPoints(), 5);
}

/*
 * The nodes from the pressed one up to the view that would scroll count.
 */
TEST_F(PointerEventsBackendTest, answersWhatTouchActionAllows) {
  startSurface({0, 1, 2});
  setTouchAction(1, TouchAction::None);
  setTouchAction(2, TouchAction::PanX | TouchAction::PanDown);
  auto canPan = [&](int view, Float x, Float y) {
    return backend_->canPan(kPointerId, getTag(view), {.x = x, .y = y});
  };
  EXPECT_TRUE(canPan(1, 0, 0));
  EXPECT_TRUE(backend_->canZoom(kPointerId, getTag(1)));

  submit(makeSample(3, 1, "touch"));
  setTouchAction(2, TouchAction::Auto);
  EXPECT_TRUE(canPan(3, 0, 0));
  EXPECT_TRUE(backend_->canZoom(kPointerId, getTag(3)));

  // The content follows the finger. It moves up to show what is below.
  EXPECT_TRUE(canPan(2, 1, -10));
  EXPECT_FALSE(canPan(2, 1, 10));
  EXPECT_TRUE(canPan(2, 10, 1));
  EXPECT_TRUE(canPan(2, -10, 1));
  EXPECT_FALSE(canPan(2, 0, 0));
  EXPECT_FALSE(backend_->canZoom(kPointerId, getTag(2)));
  EXPECT_FALSE(canPan(1, 1, -10));

  submit(makeSample(3, 0, "touch"));
  EXPECT_TRUE(canPan(1, 0, 0));

  // Only the first button of a press counts, and nothing for a pen that hovers.
  submit(makeSample(3, 1, "pen"));
  setTouchAction(1, TouchAction::Auto);
  submit(makeSample(3, 3, "pen"));
  EXPECT_FALSE(canPan(1, 0, 0));
  EXPECT_FALSE(backend_->canZoom(kPointerId, getTag(1)));
  submit(makeSample(3, 0, "pen"));
  EXPECT_TRUE(canPan(1, 0, 0));
  EXPECT_TRUE(backend_->canZoom(kPointerId, getTag(1)));
}

TEST_F(PointerEventsBackendTest, pansInOneDirection) {
  auto directions = std::vector<std::pair<TouchAction, Point>>{
      {TouchAction::PanLeft, {.x = 1, .y = 0}},
      {TouchAction::PanRight, {.x = -1, .y = 0}},
      {TouchAction::PanUp, {.x = 0, .y = 1}},
      {TouchAction::PanDown, {.x = 0, .y = -1}}};
  for (const auto& [touchAction, distance] : directions) {
    startSurface({0});
    setTouchAction(1, touchAction);
    submit(makeSample(1, 1, "touch"));
    for (const auto& [otherAction, otherDistance] : directions) {
      EXPECT_EQ(
          backend_->canPan(kPointerId, getTag(1), otherDistance),
          touchAction == otherAction);
    }
  }
}

/*
 * The axes are those of the element. A transform can turn them.
 */
TEST_F(PointerEventsBackendTest, turnsTouchActionWithTheView) {
  startSurface({0, 1});
  auto canPan = [&](int view, Float x, Float y) {
    return backend_->canPan(kPointerId, getTag(view), {.x = x, .y = y});
  };
  constexpr auto kQuarterTurn = std::numbers::pi / 2;
  setTouchAction(
      1,
      TouchAction::PanDown,
      Transform::RotateZ(static_cast<Float>(-kQuarterTurn)));
  setTouchAction(
      2,
      TouchAction::PanX,
      Transform::RotateZ(static_cast<Float>(kQuarterTurn)));
  submit(makeSample(2, 1, "touch"));

  // The turns of both views together leave the inner one upright.
  EXPECT_TRUE(canPan(2, 10, 1));
  EXPECT_TRUE(canPan(2, -10, 1));
  EXPECT_FALSE(canPan(2, 1, 10));

  // The top of the outer view is on the left. What is below comes from the
  // right.
  EXPECT_TRUE(canPan(1, -10, 1));
  EXPECT_FALSE(canPan(1, 10, 1));
}

TEST_F(PointerEventsBackendTest, sendsNothingToAStoppedSurface) {
  startSurface({0});
  EXPECT_EQ(backend_->getRoot(kSurfaceId), families_[0]);
  submit(makeSample(1, 1));
  uiManager_->stopSurface(kSurfaceId)->commitEmptyTree();
  EXPECT_EQ(backend_->getRoot(kSurfaceId), nullptr);
  EXPECT_EQ(hearEvents(), Events{});

  // A platform can be late with the end of a press.
  nativeEvents_.clear();
  submit(makeSample(1, 0));
  EXPECT_EQ(hearEvents(), Events{});
  EXPECT_EQ(nativeEvents_, Events{});
}

/*
 * A platform can forget to say that a pointer is gone, for example because its
 * view was removed. It must not count as pressed for ever.
 */
TEST_F(PointerEventsBackendTest, forgetsThePointersOnAStoppedSurface) {
  for (const auto* pointerType : {"touch", "mouse"}) {
    for (auto isLate : {false, true}) {
      startSurface({0});
      setTouchAction(1, TouchAction::None);
      submit(makeSample(1, 1, pointerType));
      if (!isLate) {
        hearEvents();
      }
      auto oldTree = uiManager_->stopSurface(kSurfaceId);
      oldTree->commitEmptyTree();
      EXPECT_TRUE(backend_->canPan(kPointerId, getTag(1), {.x = 0, .y = 10}));

      addSurface({0});
      auto downs = std::vector<bool>{};
      auto events = Events{};
      handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
        events.push_back(describe(type, event));
        if (type == "topPointerDown") {
          downs.push_back(event.isPrimary);
        }
      };
      // The identifier of the old one, and then a new one.
      for (auto pointerId : {kPointerId, kPointerId + 1}) {
        for (auto buttons : {1, 0}) {
          auto sample = makeSample(1, buttons, pointerType);
          sample.event.pointerId = pointerId;
          submit(std::move(sample));
        }
      }
      runJavaScript();
      EXPECT_EQ(downs, (std::vector<bool>{true, true}));
      EXPECT_EQ(std::ranges::count(events, "PointerUp 1"), 2);
      EXPECT_EQ(std::ranges::count(events, "Click 1"), 2);
    }
  }
}

/*
 * This test and the next one have more than one thread. They are most useful in
 * a build with a sanitizer.
 */
TEST_F(PointerEventsBackendTest, takesInputWhileHandlersRunAndViewsChange) {
  constexpr auto kPresses = 1000;
  startSurface({0, 1, 1});
  auto isDone = std::atomic<bool>{false};
  auto downCount = 0;
  auto upCount = std::atomic<int>{0};
  handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
    if (type == "topPointerDown") {
      downCount++;
      backend_->setPointerCapture(event.pointerId, families_[2]);
      EXPECT_TRUE(backend_->hasPointerCapture(event.pointerId, families_[2]));
    } else if (type == "topPointerMove") {
      backend_->releasePointerCapture(event.pointerId, families_[2]);
    } else if (type == "topPointerUp") {
      upCount++;
    }
    event.asJSIValue(*runtime_);
  };

  auto commits = std::thread([&] {
    for (auto index = 0; !isDone; index++) {
      setTouchAction(1, index % 2 == 0 ? TouchAction::PanX : TouchAction::PanY);
      if (index == 100) {
        remove(3);
      }
    }
  });
  auto input = std::thread([&] {
    for (auto press = 0; press < kPresses; press++) {
      auto isTouch = press % 2 == 1;
      auto pointerId = kPointerId + (isTouch ? 1 : 0);
      for (auto step = 0; step < 4; step++) {
        auto sample = PointerSample{};
        sample.event.pointerId = pointerId;
        sample.event.pointerType = isTouch ? "touch" : "mouse";
        sample.event.buttons = step < 3 ? 1 : 0;
        sample.event.clientPoint.x = static_cast<Float>(step);
        // One of these is gone after a while, as when a platform is late.
        sample.target = families_[step == 1 ? 3 : 2];
        sample.targetPoint = sample.event.clientPoint;
        sample.isDirect = isTouch;
        sample.canHover = !isTouch;
        submit(std::move(sample));
        backend_->canPan(pointerId, getTag(1), {.x = 1, .y = 0});
      }
      while (press - upCount > 8) {
        std::this_thread::yield();
      }
    }
    isDone = true;
  });
  while (!isDone) {
    runJavaScript();
  }
  input.join();
  commits.join();
  runJavaScript();
  EXPECT_EQ(downCount, kPresses);
  EXPECT_EQ(upCount, kPresses);
  EXPECT_THAT(errors_, ::testing::IsEmpty());
}

TEST_F(PointerEventsBackendTest, takesInputWhileASurfaceStops) {
  for (auto round = 0; round < 20; round++) {
    startSurface({0, 1});
    auto sampleCount = std::atomic<int>{0};
    auto isDone = std::atomic<bool>{false};
    auto eventCount = std::atomic<int>{0};
    handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
      eventCount++;
      if (type == "topPointerDown") {
        backend_->setPointerCapture(event.pointerId, families_[1]);
      }
      event.asJSIValue(*runtime_);
    };
    auto input = std::thread([&] {
      for (; sampleCount < 200; sampleCount++) {
        submit(makeSample(2, sampleCount % 3 == 2 ? 0 : 1, "touch"));
        backend_->canPan(kPointerId, getTag(1), {.x = 1, .y = 0});
      }
      isDone = true;
    });
    auto stop = std::thread([&] {
      // Not before JavaScript heard something, however busy the computer is.
      while (sampleCount < 50 || eventCount == 0) {
        std::this_thread::yield();
      }
      uiManager_->stopSurface(kSurfaceId)->commitEmptyTree();
    });
    while (!isDone || eventCount == 0) {
      runJavaScript();
    }
    input.join();
    stop.join();
    runJavaScript();

    eventCount = 0;
    submit(makeSample(2, 1, "touch"));
    submit(makeSample(2, 0, "touch"));
    runJavaScript();
    EXPECT_EQ(eventCount, 0);
    EXPECT_THAT(errors_, ::testing::IsEmpty());
  }
}

/*
 * Random interactions, in which handlers capture and release pointers and
 * remove views. However late JavaScript is, it must hear the same as if it had
 * handled every sample at once.
 */
TEST_F(PointerEventsBackendTest, hearsTheSameHoweverLateJavaScriptIs) {
  constexpr auto kInteractions = 2000;

  struct Input {
    int view;
    int buttons;
    int pointer;
    bool isCancelled;
    bool isDrag;
  };
  static const auto pointerTypes =
      std::vector<std::string>{"mouse", "touch", "pen", "touch"};

  for (auto seed = 1; seed <= kInteractions; seed++) {
    auto random = std::mt19937(seed);
    auto pick = [](std::mt19937& generator, int count) {
      return static_cast<int>(generator() % count);
    };

    auto viewCount = 2 + pick(random, 5);
    auto parents = std::vector<int>{};
    for (auto view = 1; view <= viewCount; view++) {
      parents.push_back(pick(random, view));
    }
    auto inputs = std::vector<Input>{};
    auto buttons = std::vector<int>(pointerTypes.size(), 0);
    auto pointerCount = 1 + pick(random, 2);
    auto firstPointer = pick(random, 3);
    for (auto index = 0; index < 4 + pick(random, 40); index++) {
      auto pointer = firstPointer + pick(random, pointerCount);
      auto isTouch = pointerTypes[pointer] == "touch";
      auto& pressed = buttons[pointer];
      auto wasPressed = pressed;
      auto isCancelled = pressed != 0 && pick(random, 20) == 0;
      if (isCancelled) {
        pressed = 0;
      } else if (pressed == 0 && (isTouch || pick(random, 3) == 0)) {
        pressed = isTouch || pick(random, 4) != 0 ? 1 : 1 + pick(random, 7);
      } else if (pick(random, 4) == 0) {
        pressed = isTouch || pick(random, 3) != 0 ? 0 : pick(random, 8);
      }
      inputs.push_back(
          {.view = pick(random, viewCount + 1),
           .buttons = pressed,
           .pointer = pointer,
           .isCancelled = isCancelled,
           .isDrag = pressed != 0 && pressed == wasPressed});
    }
    auto hasRawUpdates = pick(random, 3) == 0;
    auto actionRate = std::vector<int>{0, 5, 20, 50}[pick(random, 4)];
    auto lateness = std::vector<int>{30, 70, 100}[pick(random, 3)];

    // In which order JavaScript gets to the inputs. A move that took in older
    // ones when JavaScript was late has the place of the first one.
    auto places = std::map<int, int>{};
    for (auto index = 0; index < std::ssize(inputs); index++) {
      places[index] = index;
    }
    auto merge = [&](int olderIndex, int index) {
      auto older = places.find(olderIndex);
      if (older != places.end() && olderIndex != index) {
        places[index] = std::min(places[index], older->second);
        places.erase(older);
      }
    };
    // The inputs that JavaScript heard of, and whether it heard the move.
    auto heardInputs = std::map<int, bool>{};
    auto play = [&](bool isLate) {
      startSurface(parents);
      if (hasRawUpdates) {
        backend_->addEventListener(nullptr, "topPointerRawUpdate");
      }

      auto order = std::deque<std::pair<int, int>>{};
      for (const auto& [index, place] : places) {
        order.emplace_back(place, index);
      }
      std::ranges::sort(order);
      auto submitNext = [&] {
        auto index = order.front().second;
        order.pop_front();
        const auto& input = inputs[index];
        milliseconds_ = index;
        auto sample =
            makeSample(input.view, input.buttons, pointerTypes[input.pointer]);
        sample.event.pointerId = kPointerId + input.pointer;
        sample.isCancelled = input.isCancelled;
        if (input.isDrag &&
            !backend_->needsTarget(
                sample.event.pointerId, sample.event.buttons)) {
          sample.isTargetKnown = false;
        }
        submit(std::move(sample));
      };
      auto getIndex = [](const W3CPointerEvent& event) {
        return static_cast<int>(event.timeStamp.toDOMHighResTimeStamp()) - 1;
      };

      auto events = Events{};
      auto late = std::mt19937(seed);
      handler_ = [&](const std::string& type, const W3CPointerEvent& event) {
        auto index = getIndex(event);
        auto target = event.target->getTag() - kSurfaceId;
        const auto& coalesced = event.coalescedEvents;
        for (auto item = coalesced.rbegin(); item != coalesced.rend(); item++) {
          merge(getIndex(*item), index);
        }
        heardInputs[index] |= type == "topPointerMove";
        auto line = describe(type, event) + " of pointer " +
            std::to_string(event.pointerId) + " at " + std::to_string(index) +
            ", button " + std::to_string(event.button) + " of " +
            std::to_string(event.buttons) + ", detail " +
            std::to_string(event.detail);
        if (event.relatedTarget != nullptr) {
          line += ", related to " +
              std::to_string(event.relatedTarget->getTag() - kSurfaceId);
        }
        for (auto view = 0; view <= viewCount; view++) {
          if (backend_->hasPointerCapture(event.pointerId, families_[view])) {
            line += ", captured by " + std::to_string(view);
          }
        }
        events.push_back(line);

        // Input that arrives while the handler runs.
        while (isLate && !order.empty() && pick(late, 8) == 0) {
          submitNext();
        }

        // What a handler does depends only on the event.
        auto action = std::mt19937(
            static_cast<unsigned>(
                seed * 7919 + index * 131 + target * 17 + type.size() * 3 +
                type.back()));
        action.discard(3);
        if (pick(action, 100) >= actionRate) {
          return;
        }
        auto view = pick(action, viewCount + 1);
        auto kind = pick(action, 10);
        if (kind < 6) {
          backend_->setPointerCapture(event.pointerId, families_[view]);
        } else if (kind < 8) {
          backend_->releasePointerCapture(event.pointerId, families_[view]);
        } else if (!isRemoved(view) && view != 0) {
          remove(view);
        }
      };
      while (!order.empty()) {
        submitNext();
        if (!isLate || pick(late, 100) >= lateness) {
          runJavaScript();
        }
      }
      runJavaScript();
      return events;
    };

    auto lateEvents = play(/* isLate */ true);
    // The target of a merged move can be gone before JavaScript hears it.
    for (auto index = static_cast<int>(inputs.size()) - 1; index >= 0;
         index--) {
      if (heardInputs.contains(index)) {
        continue;
      }
      auto next = std::find_if(
          heardInputs.upper_bound(index),
          heardInputs.end(),
          [&](const auto& heard) {
            return inputs[heard.first].pointer == inputs[index].pointer;
          });
      if (next != heardInputs.end() && !next->second &&
          inputs[next->first].buttons == inputs[index].buttons) {
        merge(index, next->first);
      }
    }
    auto events = play(/* isLate */ false);
    if (lateEvents != events) {
      auto join = [](const Events& lines) {
        return std::accumulate(
            lines.begin(),
            lines.end(),
            std::string{},
            [](const auto& text, const auto& line) {
              return text + "\n    " + line;
            });
      };
      ADD_FAILURE() << "seed " << seed << "\n  late:" << join(lateEvents)
                    << "\n  on time:" << join(events);
      break;
    }
  }
}

} // namespace facebook::react
