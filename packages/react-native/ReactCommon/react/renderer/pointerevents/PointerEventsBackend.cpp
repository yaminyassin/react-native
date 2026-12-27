/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "PointerEventsBackend.h"

#include <react/renderer/mounting/ShadowTree.h>
#include <react/renderer/uimanager/UIManager.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <exception>
#include <iterator>
#include <limits>
#include <numbers>
#include <utility>

#include "PointerEventRules.h"
#include "PointerEventTree.h"

namespace facebook::react {

namespace {

constexpr int kNoButton = -1;

// The bit in `PointerEvent.buttons` for each value of `PointerEvent.button`.
// https://www.w3.org/TR/pointerevents3/#the-button-property
constexpr std::array<int, 6> kButtonBits = {1, 4, 2, 8, 16, 32};
constexpr int kAllButtons = 0b111111;

// How soon and how near a press has to follow the one before it to count as
// one more click, and how far a finger can move in a click.
constexpr auto kMultiClickTime = HighResDuration::fromMilliseconds(500);
constexpr Float kClickDistance = 10;

// How many steps can wait before a move also takes the place of an older one on
// another node. JavaScript then hears only of the last node, like in a browser.
constexpr size_t kMaxWaitingSteps = 32;

/*
 * The place in the event queue of the steps up to a number. They keep their
 * order among all other events.
 */
struct PointerEventsEntry final : public EventPayload {
  explicit PointerEventsEntry(uint64_t lastNumber) : lastNumber(lastNumber) {}

  jsi::Value asJSIValue(jsi::Runtime& /*runtime*/) const override {
    return jsi::Value::null();
  }

  EventPayloadType getType() const override {
    return EventPayloadType::PointerEventsEntry;
  }

  const uint64_t lastNumber;
};

/*
 * What is only remembered must not keep a node that was removed.
 */
using WeakPointerTarget = std::weak_ptr<PointerTarget::element_type>;

bool isSame(const WeakPointerTarget& lhs, const PointerTarget& rhs) {
  return !lhs.owner_before(rhs) && !rhs.owner_before(lhs);
}

bool isMouse(const W3CPointerEvent& event) {
  return event.pointerType == "mouse";
}

/*
 * https://www.w3.org/TR/pointerevents3/#dfn-active-pointer
 *
 * A pointer is gone with the surface it is on, also when the platform does not
 * say so. A mouse that is on none is active as long as it is connected.
 */
bool isActive(const W3CPointerEvent& event, const PointerState& state) {
  return state.path != nullptr ? isPointerTargetConnected(state.path->back())
                               : isMouse(event) && !state.isCancelled;
}

bool isNear(Point lhs, Point rhs) {
  return std::hypot(lhs.x - rhs.x, lhs.y - rhs.y) <= kClickDistance;
}

/*
 * Whether a pointer rests. It moves "relative to the screen surface": when only
 * `clientPoint` is another one, its window has moved.
 */
bool isSameMeasurement(const W3CPointerEvent& lhs, const W3CPointerEvent& rhs) {
  return lhs.screenPoint == rhs.screenPoint && lhs.width == rhs.width &&
      lhs.height == rhs.height && lhs.pressure == rhs.pressure &&
      lhs.tangentialPressure == rhs.tangentialPressure &&
      lhs.twist == rhs.twist && lhs.altitudeAngle == rhs.altitudeAngle &&
      lhs.azimuthAngle == rhs.azimuthAngle;
}

bool isMove(PointerEventType type) {
  return type == PointerEventType::Move || type == PointerEventType::RawUpdate;
}

/*
 * What React knows a node by. Empty for a node that was removed, and for the
 * root of a surface, which React does not create.
 */
SharedEventTarget getEventTarget(const PointerTarget& node) {
  if (node->getParent() == nullptr) {
    return nullptr;
  }
  std::scoped_lock lock(EventEmitter::DispatchMutex());
  return node->getEventEmitter()->getEventTarget();
}

Point floorPoint(Point point) {
  return {.x = std::floor(point.x), .y = std::floor(point.y)};
}

/*
 * https://www.w3.org/TR/pointerevents3/#converting-between-tiltx-tilty-and-altitudeangle-azimuthangle
 */
void completeOrientation(W3CPointerEvent& event) {
  constexpr double kPi = std::numbers::pi;
  if (event.altitudeAngle == static_cast<Float>(kPi / 2)) {
    // A pen that is perpendicular to the screen points nowhere.
    event.azimuthAngle = 0;
    return;
  }
  auto tangent = std::tan(static_cast<double>(event.altitudeAngle));
  auto getTilt = [&](double direction) {
    // The result is 90 degrees when the pen lies in the plane of the screen,
    // and the tangent is 0.
    auto tilt = std::abs(direction) < 1e-6 ? 0 : std::atan(direction / tangent);
    // Halves go up, also for negative numbers, as in the specification.
    return static_cast<int>(std::floor(tilt * 180 / kPi + 0.5));
  };
  event.tiltX = getTilt(std::cos(static_cast<double>(event.azimuthAngle)));
  event.tiltY = getTilt(std::sin(static_cast<double>(event.azimuthAngle)));
}

/*
 * Fills in the values of a sample that follow from the ones before.
 */
void completeSample(
    PointerSample& sample,
    const W3CPointerEvent& lastEvent,
    const PointerState& state) {
  auto& event = sample.event;
  if (sample.isCancelled) {
    // https://www.w3.org/TR/pointerevents3/#suppressing-a-pointer-event-stream
    auto timeStamp = event.timeStamp;
    event = lastEvent;
    event.timeStamp = timeStamp;
  }

  // Nothing is known about how a pointer got to the first place it is at.
  const auto& first =
      event.coalescedEvents.empty() ? event : event.coalescedEvents.front();
  auto lastPoint =
      state.path != nullptr ? lastEvent.screenPoint : first.screenPoint;
  auto complete = [&](W3CPointerEvent& item) {
    item.isPrimary = lastEvent.isPrimary;
    if (item.buttons == 0) {
      // Nothing is in contact any more.
      item.width = 1;
      item.height = 1;
      item.pressure = 0;
    } else if (std::isnan(item.pressure)) {
      // https://www.w3.org/TR/pointerevents3/#dom-pointerevent-pressure
      item.pressure = 0.5;
    }
    completeOrientation(item);
    item.movement =
        item.screenPoint - std::exchange(lastPoint, item.screenPoint);
  };
  std::ranges::for_each(event.coalescedEvents, complete);
  complete(event);
  std::ranges::for_each(event.predictedEvents, complete);
}

/*
 * Whether `touchAction` allows something on all nodes from the pressed one up
 * to a view.
 */
bool isAllowed(
    const std::vector<PressedNode>& pressedNodes,
    Tag viewTag,
    const auto& getAction) {
  for (const auto& node : pressedNodes) {
    auto action = getAction(node);
    if ((node.touchAction & action) != action) {
      return false;
    }
    if (node.tag == viewTag) {
      break;
    }
  }
  return true;
}

} // namespace

/*
 * What tells whether a release clicks, and whether the next press is one more
 * click.
 */
struct PointerEventsBackend::Press {
  std::string pointerType;
  int button{kNoButton};
  Point point;
  HighResTimeStamp time;

  /* 0 when there is no click any more. */
  int clickCount{0};
};

struct PointerEventsBackend::Pointer {
  /* The last one that arrived. */
  std::shared_ptr<const PointerSample> sample;

  /* After the last step that JavaScript heard. Its handlers change it. */
  PointerState heard;

  /* After the last step that arrived, as JavaScript will hear it. */
  PointerState latest;

  /* The same, as native listeners heard it. */
  PointerState native;

  /* Of the buttons that are pressed, if this is the primary pointer. */
  std::array<std::shared_ptr<Press>, kButtonBits.size()> presses;
  std::vector<PressedNode> pressedNodes;
};

/*
 * The deepest node at a point of a node that a platform found.
 */
struct PointerEventsBackend::DeepestTarget {
  WeakPointerTarget platformTarget;
  WeakPointerTarget node;
  PointerArea area;

  /* The value of `revision_` that this is true for. */
  uint64_t revision{0};
};

/*
 * Whether something in JavaScript listens to the moves of a node.
 */
struct PointerEventsBackend::MoveListeners {
  WeakPointerTarget target;
  bool hasMove{false};
  bool hasRawUpdate{false};

  /* The value of `revision_` that this is true for. */
  uint64_t revision{0};
};

/*
 * A step that JavaScript has not heard yet.
 */
struct PointerEventsBackend::WaitingStep {
  PointerStep step;
  std::shared_ptr<Pointer> pointer;
  uint64_t number{0};

  /* Empty until JavaScript is about to hear them. */
  std::vector<DerivedPointerEvent> events;
};

PointerEventsBackend::PointerEventsBackend(
    std::weak_ptr<const UIManager> uiManager,
    EventDispatcher::Weak eventDispatcher,
    std::weak_ptr<EventLogger> eventLogger)
    : uiManager_(std::move(uiManager)),
      eventDispatcher_(std::move(eventDispatcher)),
      eventLogger_(std::move(eventLogger)),
      lastFound_(std::make_unique<DeepestTarget>()),
      moveListeners_(std::make_unique<MoveListeners>()) {}

PointerEventsBackend::~PointerEventsBackend() noexcept = default;

void PointerEventsBackend::handleSample(PointerSample&& sample) {
  // The nodes refer to things that it owns.
  auto uiManager = uiManager_.lock();
  if (uiManager == nullptr) {
    return;
  }
  sample.event.buttons &= kAllButtons;
  if (sample.isCancelled) {
    // The pointer stays where it was.
    sample.isTargetKnown = false;
  } else if (sample.target != nullptr) {
    sample.target =
        findDeepestTarget(*uiManager, sample.target, sample.targetPoint);
  }
  auto steps = std::vector<PointerStep>{};
  auto nativeEvents =
      std::vector<std::pair<const PointerStep*, DerivedPointerEvent>>{};
  auto lastNewNumber = uint64_t{0};
  {
    std::scoped_lock lock(mutex_);
    updateLatestStates();
    auto pointer = findOrCreatePointer(sample);
    if (pointer == nullptr) {
      return;
    }

    steps = createSteps(*uiManager, *pointer, std::move(sample));
    pointer->sample = steps.front().sample;
    for (const auto& step : steps) {
      // A handler can capture the pointer after native listeners heard what
      // follows. For them the capture begins now.
      pointer->native.pendingCapture = pointer->latest.pendingCapture;
      for (auto& event : derivePointerEvents(pointer->native, step)) {
        // Native listeners hear of every move at once. They only get this event
        // too when something listens to it, like an `Animated.event`.
        if (event.type != PointerEventType::RawUpdate ||
            getMoveListeners(event.target).hasRawUpdate) {
          nativeEvents.emplace_back(&step, std::move(event));
        }
      }

      const auto events = derivePointerEvents(pointer->latest, step);
      if (waitingSteps_.empty() && !isDispatching_ && !isHeard(events)) {
        pointer->heard = pointer->latest;
        continue;
      }
      if (step.kind == PointerStep::Kind::Arrive && step.button == kNoButton &&
          events.empty()) {
        // Nothing changed.
        continue;
      }
      if (mergeIntoWaitingStep(*pointer, step, events)) {
        continue;
      }
      lastNewNumber = ++lastStepNumber_;
      waitingSteps_.push_back(
          {.step = step, .pointer = pointer, .number = lastNewNumber});
    }
  }

  auto eventDispatcher = eventDispatcher_.lock();
  if (eventDispatcher == nullptr) {
    return;
  }
  // Without the lock: a listener can call back.
  for (const auto& [step, event] : nativeEvents) {
    const auto& description = getPointerEventDescription(event.type);
    eventDispatcher->notifyListeners(RawEvent(
        description.name,
        std::make_shared<W3CPointerEvent>(
            createPayload(*uiManager, *step, event)),
        getEventTarget(event.target),
        event.target,
        description.priority == ReactEventPriority::Discrete
            ? RawEvent::Category::Discrete
            : RawEvent::Category::Continuous,
        /* isUnique */ false,
        step->sample->event.timeStamp));
  }
  if (lastNewNumber != 0) {
    eventDispatcher->enqueueEvent(RawEvent(
        "pointerEvents",
        std::make_shared<PointerEventsEntry>(lastNewNumber),
        /* eventTarget */ nullptr,
        /* shadowNodeFamily */ {}));
  }
}

bool PointerEventsBackend::needsTarget(int pointerId, int buttons) {
  auto uiManager = uiManager_.lock();
  if (uiManager == nullptr) {
    return false;
  }
  std::scoped_lock lock(mutex_);
  if (isDispatching_ || !waitingSteps_.empty()) {
    return true;
  }
  auto pointer = findPointer(pointerId, &Pointer::heard);
  return pointer == nullptr || pointer->heard.buttons != buttons ||
      !isPointerTargetConnected(pointer->heard.pendingCapture) ||
      // Its handlers come between the arrival of a sample and the move.
      getMoveListeners(pointer->heard.pendingCapture).hasRawUpdate;
}

/*
 * Pointers move much more often than views change, and mostly in one node. So
 * most samples do not have to look at the tree.
 */
PointerTarget PointerEventsBackend::findDeepestTarget(
    const UIManager& uiManager,
    const PointerTarget& platformTarget,
    Point point) {
  auto revision = revision_.load();
  const auto& area = lastFound_->area;
  if (isSame(lastFound_->platformTarget, platformTarget) &&
      lastFound_->revision == revision && point.x > area.start.x &&
      point.y > area.start.y && point.x < area.end.x && point.y < area.end.y) {
    if (auto node = lastFound_->node.lock()) {
      return node;
    }
  }
  auto deepest = findDeepestNode(uiManager, platformTarget, point);
  *lastFound_ = {
      .platformTarget = platformTarget,
      .node = deepest.node,
      .area = deepest.area,
      .revision = revision};
  return deepest.node;
}

std::shared_ptr<PointerEventsBackend::Pointer>
PointerEventsBackend::findPointer(int pointerId, PointerState Pointer::* state)
    const {
  auto pointer = std::ranges::find_if(pointers_, [&](const auto& item) {
    const auto& event = item->sample->event;
    return event.pointerId == pointerId && isActive(event, *item.*state);
  });
  return pointer == pointers_.end() ? nullptr : *pointer;
}

std::shared_ptr<PointerEventsBackend::Pointer>
PointerEventsBackend::findOrCreatePointer(const PointerSample& sample) {
  if (waitingSteps_.empty()) {
    std::erase_if(pointers_, [](const auto& pointer) {
      return !isActive(pointer->sample->event, pointer->latest);
    });
  }
  // One whose end waits for JavaScript does not count. The platform can use its
  // identifier again.
  const auto& event = sample.event;
  if (auto pointer = findPointer(event.pointerId, &Pointer::latest)) {
    return pointer;
  }

  auto isHovering = sample.canHover && sample.target != nullptr;
  if (sample.isCancelled || (event.buttons == 0 && !isHovering)) {
    return nullptr;
  }
  auto firstSample = std::make_shared<PointerSample>(sample);
  // https://www.w3.org/TR/pointerevents3/#dfn-primary-pointer
  firstSample->event.isPrimary =
      isMouse(event) || std::ranges::none_of(pointers_, [&](const auto& other) {
        const auto& otherEvent = other->sample->event;
        return otherEvent.pointerType == event.pointerType &&
            isActive(otherEvent, other->latest);
      });
  return pointers_.emplace_back(
      std::make_shared<Pointer>(Pointer{.sample = std::move(firstSample)}));
}

std::vector<PointerStep> PointerEventsBackend::createSteps(
    const UIManager& uiManager,
    Pointer& pointer,
    PointerSample&& sample) {
  using Kind = PointerStep::Kind;

  const auto& event = sample.event;
  const auto& lastEvent = pointer.sample->event;
  const auto& state = pointer.latest;
  completeSample(sample, lastEvent, state);

  // A pointer that appears moves there.
  auto isUnchanged = [&](const auto& item) {
    return isSameMeasurement(item, lastEvent);
  };
  auto isStill = state.path != nullptr && isUnchanged(event) &&
      std::ranges::all_of(event.coalescedEvents, isUnchanged);

  // A finger that drags does not click, and a press that was cancelled does not
  // count for a double click.
  for (const auto& press : pointer.presses) {
    auto isFar = [&](const auto& item) {
      return !isNear(item.clientPoint, press->point);
    };
    if (press != nullptr &&
        (sample.isCancelled ||
         (sample.isDirect &&
          (isFar(event) ||
           std::ranges::any_of(event.coalescedEvents, isFar))))) {
      press->clickCount = 0;
    }
  }

  // The nodes around a node never change.
  auto hitPath = state.path != nullptr && state.path->front() == sample.target
      ? state.path
      : getPointerPath(sample.target);
  // The last sample is kept, and must not keep a node that was removed.
  sample.target = nullptr;
  auto pressedPath = hitPath;
  if (sample.isTargetKnown && hitPath == nullptr && state.path != nullptr &&
      state.buttons != 0) {
    // A pressed pointer that left the surface is over its root, like over
    // `<html>` in a browser.
    pressedPath = getPointerPath(state.path->back());
  }

  auto sharedSample = std::make_shared<const PointerSample>(std::move(sample));
  auto buttons = state.buttons;
  auto steps = std::vector<PointerStep>{};
  auto add = [&](Kind kind,
                 int button,
                 PointerEventType type =
                     PointerEventType::Move) -> PointerStep& {
    return steps.emplace_back(
        PointerStep{
            .kind = kind,
            .type = type,
            .button = button,
            .buttons = buttons,
            .sample = sharedSample,
            .hitPath = kind == Kind::End ? hitPath : pressedPath});
  };

  if (sharedSample->isCancelled) {
    auto button = std::exchange(buttons, 0) != 0 ? 0 : kNoButton;
    add(Kind::Arrive, button);
    add(Kind::Act, button, PointerEventType::Cancel);
    add(Kind::End, button);
    return steps;
  }

  const auto& current = sharedSample->event;
  if (current.buttons == buttons) {
    if (isStill) {
      add(Kind::Arrive, kNoButton);
      return steps;
    }
    add(Kind::Move, kNoButton).hasRawUpdate = true;
    return steps;
  }

  // A sample can change more than one button. There is an event for each one,
  // as if they had changed one after the other. Presses come first, so that a
  // press does not end and start again in between. The primary button is the
  // last one to be released, so that it gets the `pointerup`.
  for (auto button = 0; button < std::ssize(kButtonBits); button++) {
    auto bit = kButtonBits[button];
    if ((current.buttons & ~buttons & bit) == 0) {
      continue;
    }
    auto isFirst = buttons == 0;
    buttons |= bit;
    if (isFirst) {
      pointer.pressedNodes = hitPath != nullptr
          ? getPressedNodes(uiManager, *hitPath->front(), current.clientPoint)
          : std::vector<PressedNode>{};
    }
    // Only the primary pointer clicks.
    if (current.isPrimary) {
      auto isRepeated = lastPress_ != nullptr &&
          lastPress_->pointerType == current.pointerType &&
          lastPress_->button == button &&
          current.timeStamp - lastPress_->time < kMultiClickTime &&
          isNear(current.clientPoint, lastPress_->point);
      lastPress_ = std::make_shared<Press>(Press{
          .pointerType = current.pointerType,
          .button = button,
          .point = current.clientPoint,
          .time = current.timeStamp,
          .clickCount = isRepeated ? lastPress_->clickCount + 1 : 1});
      pointer.presses[button] = lastPress_;
    }
    add(Kind::Arrive, button).hasRawUpdate = !isFirst;
    add(Kind::Act,
        button,
        isFirst ? PointerEventType::Down : PointerEventType::Move);
  }
  for (auto button = static_cast<int>(kButtonBits.size()) - 1; button >= 0;
       button--) {
    auto bit = kButtonBits[button];
    if ((~current.buttons & buttons & bit) == 0) {
      continue;
    }
    buttons &= ~bit;
    auto isLast = buttons == 0;
    add(Kind::Arrive, button).hasRawUpdate = !isLast;
    add(Kind::Act,
        button,
        isLast ? PointerEventType::Up : PointerEventType::Move);
    auto& end = add(isLast ? Kind::End : Kind::Click, button);
    if (auto press = std::exchange(pointer.presses[button], nullptr)) {
      end.clickCount = press->clickCount;
    }
  }
  return steps;
}

PointerTarget PointerEventsBackend::getRoot(SurfaceId surfaceId) const {
  auto root = PointerTarget{};
  if (auto uiManager = uiManager_.lock()) {
    uiManager->getShadowTreeRegistry().visit(
        surfaceId, [&](const ShadowTree& shadowTree) {
          root =
              shadowTree.getCurrentRevision().rootShadowNode->getFamilyShared();
        });
  }
  return root;
}

void PointerEventsBackend::setMaxTouchPoints(int maxTouchPoints) {
  maxTouchPoints_ = maxTouchPoints;
}

int PointerEventsBackend::getMaxTouchPoints() const {
  return maxTouchPoints_;
}

bool PointerEventsBackend::canPan(int pointerId, Tag viewTag, Point distance)
    const {
  std::scoped_lock lock(mutex_);
  auto pointer = findPointer(pointerId, &Pointer::latest);
  return pointer == nullptr || pointer->latest.buttons == 0 ||
      isAllowed(pointer->pressedNodes, viewTag, [&](const auto& node) {
           // The content follows the pointer.
           auto x = distance.x * node.right.x + distance.y * node.down.x;
           auto y = distance.x * node.right.y + distance.y * node.down.y;
           if (std::abs(x) > std::abs(y)) {
             return x > 0 ? TouchAction::PanLeft : TouchAction::PanRight;
           }
           if (y != 0) {
             return y > 0 ? TouchAction::PanUp : TouchAction::PanDown;
           }
           return TouchAction::PanX | TouchAction::PanY;
         });
}

bool PointerEventsBackend::canZoom(int pointerId, Tag viewTag) const {
  std::scoped_lock lock(mutex_);
  auto pointer = findPointer(pointerId, &Pointer::latest);
  return pointer == nullptr || pointer->latest.buttons == 0 ||
      isAllowed(pointer->pressedNodes, viewTag, [](const auto& /*node*/) {
           return TouchAction::PinchZoom;
         });
}

/*
 * Browsers merge moves that JavaScript did not hear yet into one event.
 * https://www.w3.org/TR/pointerevents3/#coalesced-events
 *
 * Lets a step that waits take the values of a new one, and returns whether one
 * did. Moves of different pointers can change places, but nothing else can.
 */
bool PointerEventsBackend::mergeIntoWaitingStep(
    const Pointer& pointer,
    const PointerStep& step,
    const std::vector<DerivedPointerEvent>& events) {
  // JavaScript has heard a part of the step already when its `pointerrawupdate`
  // is gone.
  auto isWholeMove = [](const PointerStep& step) {
    return step.kind == PointerStep::Kind::Move && step.hasRawUpdate;
  };
  if (!isWholeMove(step)) {
    return false;
  }
  auto waiting = std::find_if(
      waitingSteps_.rbegin(), waitingSteps_.rend(), [&](const auto& item) {
        return !isWholeMove(item.step) || item.pointer.get() == &pointer;
      });
  if (waiting == waitingSteps_.rend() || !isWholeMove(waiting->step)) {
    return false;
  }

  // Boundary events come first.
  auto hasSameTarget =
      !events.empty() && events.front().type == PointerEventType::RawUpdate;
  if (!hasSameTarget && waitingSteps_.size() < kMaxWaitingSteps) {
    return false;
  }
  auto samples = std::move(waiting->step.olderSamples);
  samples.push_back(std::move(waiting->step.sample));
  waiting->step = step;
  waiting->step.olderSamples = std::move(samples);
  return true;
}

/*
 * When a handler captured a pointer or the tree changed, the steps that wait
 * have other events now, and leave the pointers in other states.
 */
void PointerEventsBackend::updateLatestStates() {
  auto revision = revision_.load();
  if (derivedRevision_ == revision) {
    return;
  }
  derivedRevision_ = revision;
  for (auto& pointer : pointers_) {
    pointer->latest = pointer->heard;
  }
  for (const auto& waiting : waitingSteps_) {
    derivePointerEvents(waiting.pointer->latest, waiting.step);
  }
}

#pragma mark - JavaScript thread

void PointerEventsBackend::dispatchEvents(
    jsi::Runtime& runtime,
    const EventPayload& payload,
    const DispatchToJavaScript& dispatch) {
  auto uiManager = uiManager_.lock();
  if (uiManager == nullptr) {
    return;
  }
  auto lastNumber = static_cast<const PointerEventsEntry&>(payload).lastNumber;
  auto eventLogger = eventLogger_.lock();
  auto firstError = std::exception_ptr{};
  // An error in a handler must not keep a pointer pressed or captured. The
  // event queue drops what comes after an error, so it is thrown at the very
  // end.
  auto run = [&](const auto& callback) {
    try {
      callback();
      return true;
    } catch (...) {
      if (firstError == nullptr) {
        firstError = std::current_exception();
        lastNumber = std::numeric_limits<uint64_t>::max();
      }
      return false;
    }
  };

  while (auto waiting = takeWaitingStep(lastNumber)) {
    for (const auto& event : waiting->events) {
      auto listeningTargetCount =
          countListeningTargets(event.type, event.target);
      if (listeningTargetCount == 0) {
        continue;
      }
      if (!isPointerTargetConnected(event.target)) {
        // A handler of an event before this one removed it.
        continue;
      }
      auto eventTarget = getEventTarget(event.target);
      if (eventTarget != nullptr) {
        std::scoped_lock lock(EventEmitter::DispatchMutex());
        eventTarget->retain(runtime);
      }

      const auto& description = getPointerEventDescription(event.type);
      auto timeStamp = waiting->step.sample->event.timeStamp;
      auto eventPayload = createPayload(*uiManager, waiting->step, event);
      eventPayload.listeningTargetCount = listeningTargetCount;
      if (isPointerTargetConnected(event.relatedTarget)) {
        eventPayload.relatedTarget = event.relatedTarget;
      }
      auto loggingTag = EMPTY_EVENT_TAG;
      if (eventLogger != nullptr) {
        loggingTag =
            eventLogger->onEventStart(description.name, eventTarget, timeStamp);
        eventLogger->onEventProcessingStart(loggingTag);
      }
      run([&] {
        dispatch(
            eventTarget.get(),
            description.name,
            description.priority,
            eventPayload,
            timeStamp);
      });
      // Like in a browser, what a handler changes is rendered before the next
      // event. It can remove the target, or add a handler for that event. An
      // error in a microtask leaves the ones after it.
      while (!run([&] { runtime.drainMicrotasks(); })) {
      }
      if (eventLogger != nullptr) {
        eventLogger->onEventProcessingEnd(loggingTag);
      }
      if (eventTarget != nullptr) {
        eventTarget->release(runtime);
      }
    }
  }

  if (firstError != nullptr) {
    std::rethrow_exception(firstError);
  }
}

std::optional<PointerEventsBackend::WaitingStep>
PointerEventsBackend::takeWaitingStep(uint64_t lastNumber) {
  std::scoped_lock lock(mutex_);
  isDispatching_ =
      !waitingSteps_.empty() && waitingSteps_.front().number <= lastNumber;
  if (!isDispatching_) {
    return std::nullopt;
  }
  auto waiting = std::move(waitingSteps_.front());
  waitingSteps_.pop_front();
  waiting.events = derivePointerEvents(waiting.pointer->heard, waiting.step);

  // When something hears the `pointerrawupdate`, it can change what follows.
  // The rest of the step is a step of its own then.
  auto rawUpdate = std::ranges::find(
      waiting.events, PointerEventType::RawUpdate, &DerivedPointerEvent::type);
  if (rawUpdate != waiting.events.end() &&
      getMoveListeners(rawUpdate->target).hasRawUpdate) {
    auto& rest = waitingSteps_.emplace_front(waiting);
    rest.step.hasRawUpdate = false;
    waiting.events.erase(std::next(rawUpdate), waiting.events.end());
  }
  return waiting;
}

PointerEventsBackend::CaptureResult PointerEventsBackend::setPointerCapture(
    int pointerId,
    const PointerTarget& node) {
  std::scoped_lock lock(mutex_);
  auto pointer = findPointer(pointerId, &Pointer::heard);
  if (pointer == nullptr) {
    return CaptureResult::PointerNotFound;
  }
  if (!isPointerTargetConnected(node)) {
    return CaptureResult::NodeNotConnected;
  }
  // Has no effect for a pointer that is on another surface.
  auto& state = pointer->heard;
  if (state.buttons != 0 && state.path != nullptr &&
      state.path->back()->getSurfaceId() == node->getSurfaceId()) {
    state.pendingCapture = node;
    revision_++;
  }
  return CaptureResult::Success;
}

PointerEventsBackend::CaptureResult PointerEventsBackend::releasePointerCapture(
    int pointerId,
    const PointerTarget& node) {
  std::scoped_lock lock(mutex_);
  auto pointer = findPointer(pointerId, &Pointer::heard);
  if (pointer == nullptr) {
    return CaptureResult::PointerNotFound;
  }
  if (pointer->heard.pendingCapture == node) {
    pointer->heard.pendingCapture = nullptr;
    revision_++;
  }
  return CaptureResult::Success;
}

bool PointerEventsBackend::hasPointerCapture(
    int pointerId,
    const PointerTarget& node) const {
  std::scoped_lock lock(mutex_);
  auto pointer = findPointer(pointerId, &Pointer::heard);
  return pointer != nullptr && node != nullptr &&
      pointer->heard.pendingCapture == node;
}

void PointerEventsBackend::addEventListener(
    const PointerTarget& node,
    const std::string& eventName) {
  for (const auto& description : getPointerEventDescriptions()) {
    if (description.name == eventName) {
      // Removing a listener is so rare that nothing keeps count.
      if (node != nullptr) {
        node->addEventListeners(description.listeners);
      } else {
        globalListeners_ |= description.listeners;
      }
      revision_++;
    }
  }
}

void PointerEventsBackend::shadowTreeDidCommit(
    const ShadowTree& /*shadowTree*/,
    const RootShadowNode::Shared& /*rootShadowNode*/,
    const std::vector<
        const LayoutableShadowNode*>& /*affectedLayoutableNodes*/) noexcept {
  revision_++;
}

/*
 * Pointers move so often, and mostly in one node, that the last answer is kept.
 */
const PointerEventsBackend::MoveListeners&
PointerEventsBackend::getMoveListeners(const PointerTarget& target) {
  auto revision = revision_.load();
  if (!isSame(moveListeners_->target, target) ||
      moveListeners_->revision != revision) {
    *moveListeners_ = {
        .target = target,
        .hasMove = hasListener(PointerEventType::Move, target),
        .hasRawUpdate = hasListener(PointerEventType::RawUpdate, target),
        .revision = revision};
  }
  return *moveListeners_;
}

/*
 * Whether something in JavaScript listens to one of these events.
 */
bool PointerEventsBackend::isHeard(
    const std::vector<DerivedPointerEvent>& events) {
  return std::ranges::any_of(events, [&](const auto& event) {
    if (!isMove(event.type)) {
      return hasListener(event.type, event.target);
    }
    const auto& listeners = getMoveListeners(event.target);
    return listeners.hasMove || listeners.hasRawUpdate;
  });
}

/*
 * Whether something in JavaScript listens to an event of a node.
 */
bool PointerEventsBackend::hasListener(
    PointerEventType type,
    const PointerTarget& target) const {
  return countListeningTargets(type, target, /* isOneEnough */ true) != 0;
}

/*
 * How many targets of an event, from the first one up, can have a listener in
 * JavaScript. The ones after the last listener do not count.
 */
int PointerEventsBackend::countListeningTargets(
    PointerEventType type,
    PointerTarget target,
    bool isOneEnough) const {
  const auto& description = getPointerEventDescription(type);
  auto listeners = description.listeners;
  if ((globalListeners_ & listeners) != 0) {
    // JavaScript has more targets above the root of a surface, like `window`.
    return std::numeric_limits<int>::max();
  }
  auto result = 0;
  for (auto count = 1; target != nullptr; count++) {
    // The props of a text in a text do not tell native code what it listens to.
    auto isView = target->getComponentDescriptor().getTraits().check(
        ShadowNodeTraits::Trait::ViewKind);
    if (!isView || (target->getEventListeners() & listeners) != 0) {
      result = count;
      if (isOneEnough) {
        return result;
      }
    }
    if (!description.bubbles) {
      listeners = description.captureListeners;
    }
    target = target->getParent();
  }
  return result;
}

W3CPointerEvent PointerEventsBackend::createPayload(
    const UIManager& uiManager,
    const PointerStep& step,
    const DerivedPointerEvent& event) const {
  auto payload = step.sample->event;
  if (event.type != PointerEventType::Move) {
    payload.predictedEvents.clear();
  }
  if (!isMove(event.type)) {
    payload.coalescedEvents.clear();
    payload.movement = {};
  } else if (!step.olderSamples.empty()) {
    auto moves = std::vector<W3CPointerEvent>{};
    auto add = [&](const PointerSample& sample) {
      const auto& list = sample.event.coalescedEvents;
      if (list.empty()) {
        moves.push_back(sample.event);
      } else {
        moves.insert(moves.end(), list.begin(), list.end());
      }
    };
    for (const auto& sample : step.olderSamples) {
      add(*sample);
    }
    add(*step.sample);
    payload.coalescedEvents = std::move(moves);
  }

  auto isMouseEvent = event.type == PointerEventType::Click ||
      event.type == PointerEventType::AuxClick ||
      event.type == PointerEventType::ContextMenu;
  if (isMouseEvent) {
    // These have the coordinates and the modifiers of a mouse event. All fields
    // that only a pointer event has are at their defaults, except the
    // identifier and the type.
    // https://www.w3.org/TR/pointerevents3/#click-auxclick-and-contextmenu
    auto mouseEvent = W3CPointerEvent{};
    mouseEvent.pressure = 0;
    mouseEvent.pointerId = payload.pointerId;
    mouseEvent.pointerType = payload.pointerType;
    mouseEvent.clientPoint = floorPoint(payload.clientPoint);
    mouseEvent.screenPoint = floorPoint(payload.screenPoint);
    mouseEvent.offsetPoint = floorPoint(
        getOffsetPoint(uiManager, *event.target, payload.clientPoint));
    mouseEvent.ctrlKey = payload.ctrlKey;
    mouseEvent.shiftKey = payload.shiftKey;
    mouseEvent.altKey = payload.altKey;
    mouseEvent.metaKey = payload.metaKey;
    mouseEvent.timeStamp = payload.timeStamp;
    mouseEvent.detail = step.clickCount;
    payload = std::move(mouseEvent);
  }

  // `pointercancel` keeps the values of the event before it.
  // https://www.w3.org/TR/pointerevents3/#suppressing-a-pointer-event-stream
  auto keepsPressure = isMouseEvent || event.type == PointerEventType::Cancel;
  auto complete = [&](W3CPointerEvent& item) {
    auto isPressed = step.buttons != 0;
    if (!keepsPressure && isPressed != (item.buttons != 0)) {
      // The sample released more than one button and this is not the last one,
      // or the pointer was cancelled.
      item.pressure = isPressed ? 0.5 : 0;
    }
    item.button = event.type == PointerEventType::Click ? 0 : step.button;
    item.buttons = step.buttons;
    item.target = event.target;
    if (!isMouseEvent) {
      item.uiManager = uiManager_;
    }
  };
  complete(payload);
  std::ranges::for_each(payload.predictedEvents, complete);
  if (!payload.coalescedEvents.empty()) {
    payload.movement = {};
    for (auto& item : payload.coalescedEvents) {
      complete(item);
      item.predictedEvents.clear();
      payload.movement += item.movement;
    }
  }
  payload.isForDocument = event.isForDocument;
  return payload;
}

} // namespace facebook::react
