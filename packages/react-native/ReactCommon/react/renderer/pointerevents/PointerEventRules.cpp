/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "PointerEventRules.h"

#include <react/renderer/core/EventEmitter.h>

#include <algorithm>
#include <mutex>
#include <utility>

namespace facebook::react {

namespace {

constexpr int kSecondaryButton = 2;
constexpr int kEraserButton = 5;

// `EventEmitter::DispatchMutex()` must be locked.
bool isConnected(const PointerTarget& node) {
  return node != nullptr &&
      node->getEventEmitter()->getEventTarget() != nullptr;
}

/*
 * The part of a path that is in the tree. The whole path when its surface has
 * stopped: the pointer is gone with it, and not outside of all surfaces.
 */
PointerPath getConnectedPart(const PointerPath& path) {
  if (path == nullptr) {
    return nullptr;
  }
  auto first = std::find_if(path->begin(), path->end(), isConnected);
  if (first == path->begin() || first == path->end()) {
    return path;
  }
  return std::make_shared<const std::vector<PointerTarget>>(first, path->end());
}

/*
 * Derives the events of one step.
 */
class Derivation final {
 public:
  Derivation(PointerState& state, const PointerStep& step)
      : state_(state), step_(step), sample_(*step.sample) {}

  std::vector<DerivedPointerEvent> run() {
    using Kind = PointerStep::Kind;

    if (isTargetUnknown()) {
      return {};
    }
    // Enough for a move, which is what most steps are.
    events_.reserve(2);
    switch (step_.kind) {
      case Kind::Arrive:
        arrive();
        // A button that is pressed counts only after these events: a handler of
        // `pointerover` cannot capture the pointer yet.
        state_.buttons &= step_.buttons;
        break;
      case Kind::Move:
        arrive();
        act(PointerEventType::Move);
        break;
      case Kind::Act:
        stay();
        act(step_.type);
        break;
      case Kind::Click:
        click(state_.capture);
        break;
      case Kind::End:
        end();
        break;
    }
    return std::move(events_);
  }

 private:
  /*
   * A platform does not look for what is under a pointer that a node captures.
   * When something ended the capture since then, like a timer, the next sample
   * says where the pointer is.
   */
  bool isTargetUnknown() const {
    return !sample_.isTargetKnown && !sample_.isCancelled &&
        !isConnected(state_.pendingCapture);
  }

  void arrive() {
    processPendingPointerCapture();
    if (state_.capture == nullptr) {
      moveTo(getHitPath());
    }
    if (step_.hasRawUpdate) {
      emit(PointerEventType::RawUpdate, state_.getTarget());
    }
  }

  /*
   * The pointer has arrived already. It only moves when its target was removed
   * since. What a handler did with the capture counts from the next sample on.
   */
  void stay() {
    if (!isConnected(state_.getTarget())) {
      arrive();
    }
  }

  void act(PointerEventType type) {
    auto target = state_.getTarget();
    auto isPress = (step_.buttons & ~state_.buttons) != 0;
    state_.buttons = step_.buttons;
    if (isPress) {
      state_.pressed[step_.button] = target;
    }
    if (type == PointerEventType::Down && sample_.isDirect) {
      // https://www.w3.org/TR/pointerevents3/#implicit-pointer-capture
      state_.pendingCapture = target;
    }
    emit(type, target);
    if (isPress && step_.button == kSecondaryButton) {
      emit(PointerEventType::ContextMenu, target);
    }
  }

  void end() {
    state_.isCancelled = sample_.isCancelled;
    // https://www.w3.org/TR/pointerevents3/#implicit-release-of-pointer-capture
    auto capture = state_.capture;
    state_.pendingCapture = nullptr;
    processPendingPointerCapture();
    click(capture);
    state_.pressed = {};
    if (sample_.isCancelled || !sample_.canHover) {
      moveTo(nullptr);
    } else if (capture != nullptr || step_.hitPath == nullptr) {
      moveTo(getHitPath());
    }
  }

  /*
   * What is under the pointer, as far as it is still in the tree.
   */
  PointerPath getHitPath() const {
    return getConnectedPart(
        sample_.isTargetKnown ? step_.hitPath : state_.path);
  }

  /*
   * https://www.w3.org/TR/pointerevents3/#process-pending-pointer-capture
   *
   * The boundary events reach a new target before `gotpointercapture`, like in
   * browsers.
   */
  void processPendingPointerCapture() {
    if (!isConnected(state_.pendingCapture)) {
      state_.pendingCapture = nullptr;
    }
    if (state_.capture == state_.pendingCapture) {
      return;
    }
    if (isConnected(state_.capture)) {
      emit(PointerEventType::LostCapture, state_.capture);
    } else if (state_.capture != nullptr) {
      events_.push_back(
          {.type = PointerEventType::LostCapture,
           .target = state_.path->back(),
           .relatedTarget = nullptr,
           .isForDocument = true});
    }
    state_.capture = state_.pendingCapture;
    if (state_.capture != nullptr) {
      moveTo(getPointerPath(state_.capture));
      emit(PointerEventType::GotCapture, state_.capture);
    }
  }

  /*
   * https://www.w3.org/TR/pointerevents3/#boundary-events
   */
  void moveTo(PointerPath newPath) {
    auto oldTarget = state_.getTarget();
    auto oldPath = std::exchange(state_.path, std::move(newPath));
    auto newTarget = state_.getTarget();
    if (oldTarget == newTarget) {
      return;
    }

    static const auto* emptyPath = new std::vector<PointerTarget>();
    const auto& from = oldPath != nullptr ? *oldPath : *emptyPath;
    const auto& to = state_.path != nullptr ? *state_.path : *emptyPath;
    // The common ancestors are at the end of both.
    auto [fromCommon, toCommon] =
        std::mismatch(from.rbegin(), from.rend(), to.rbegin(), to.rend());
    // When the old target was removed, the pointer comes from the node around
    // it.
    auto previous = std::find_if(from.begin(), from.end(), isConnected);
    auto previousTarget = previous == from.end() ? nullptr : *previous;

    emit(PointerEventType::Out, oldTarget, newTarget);
    for (auto node = from.begin(); node != fromCommon.base(); node++) {
      emit(PointerEventType::Leave, *node, newTarget);
    }
    emit(PointerEventType::Over, newTarget, previousTarget);
    for (auto node = toCommon; node != to.rend(); node++) {
      emit(PointerEventType::Enter, *node, previousTarget);
    }
  }

  /*
   * https://www.w3.org/TR/pointerevents3/#click-auxclick-and-contextmenu
   *
   * The target is the node that captured the pointer when the button was
   * released, or else the nearest common ancestor of where it was pressed and
   * released. There is no click when the node that was pressed, or the one that
   * captured the pointer, was removed: the user did not click what is there
   * now.
   */
  void click(const PointerTarget& capture) {
    // Not every step has a button.
    if (step_.clickCount == 0) {
      return;
    }
    const auto& pressed = state_.pressed[step_.button];
    if (!isConnected(pressed)) {
      return;
    }
    auto target = capture;
    if (capture == nullptr && state_.path != nullptr) {
      const auto& path = *state_.path;
      target = pressed;
      while (target != nullptr &&
             std::find(path.begin(), path.end(), target) == path.end()) {
        target = target->getParent();
      }
    }
    auto isPrimaryButton = step_.button == 0 || step_.button == kEraserButton;
    emit(
        isPrimaryButton ? PointerEventType::Click : PointerEventType::AuxClick,
        target);
  }

  /*
   * A node that was removed gets no events.
   */
  void emit(
      PointerEventType type,
      const PointerTarget& target,
      const PointerTarget& relatedTarget = nullptr) {
    if (isConnected(target)) {
      events_.push_back(
          {.type = type, .target = target, .relatedTarget = relatedTarget});
    }
  }

  PointerState& state_;
  const PointerStep& step_;
  const PointerSample& sample_;
  std::vector<DerivedPointerEvent> events_;
};

} // namespace

const std::array<PointerEventDescription, 14>& getPointerEventDescriptions() {
  using enum ViewEvents::Offset;
  constexpr auto kDiscrete = ReactEventPriority::Discrete;
  constexpr auto kContinuous = ReactEventPriority::Continuous;
  constexpr auto describe = [](const char* name,
                               ViewEvents::Offset listener,
                               ViewEvents::Offset captureListener,
                               ReactEventPriority priority,
                               bool bubbles = true) {
    auto captureListeners = uint64_t{1} << static_cast<size_t>(captureListener);
    return PointerEventDescription{
        .name = name,
        .listeners =
            captureListeners | uint64_t{1} << static_cast<size_t>(listener),
        .captureListeners = captureListeners,
        .priority = priority,
        .bubbles = bubbles};
  };

  static const auto* descriptions = new std::array<PointerEventDescription, 14>{
      describe("topPointerOver", PointerOver, PointerOverCapture, kContinuous),
      describe(
          "topPointerEnter",
          PointerEnter,
          PointerEnterCapture,
          kContinuous,
          /* bubbles */ false),
      describe("topPointerDown", PointerDown, PointerDownCapture, kDiscrete),
      describe(
          "topPointerRawUpdate",
          PointerRawUpdate,
          PointerRawUpdateCapture,
          kContinuous),
      describe("topPointerMove", PointerMove, PointerMoveCapture, kContinuous),
      describe("topPointerUp", PointerUp, PointerUpCapture, kDiscrete),
      describe(
          "topPointerCancel", PointerCancel, PointerCancelCapture, kDiscrete),
      describe("topPointerOut", PointerOut, PointerOutCapture, kContinuous),
      describe(
          "topPointerLeave",
          PointerLeave,
          PointerLeaveCapture,
          kContinuous,
          /* bubbles */ false),
      describe(
          "topGotPointerCapture",
          GotPointerCapture,
          GotPointerCaptureCapture,
          kDiscrete),
      describe(
          "topLostPointerCapture",
          LostPointerCapture,
          LostPointerCaptureCapture,
          kDiscrete),
      describe("topClick", Click, ClickCapture, kDiscrete),
      describe("topAuxClick", AuxClick, AuxClickCapture, kDiscrete),
      describe("topContextMenu", ContextMenu, ContextMenuCapture, kDiscrete),
  };
  return *descriptions;
}

const PointerEventDescription& getPointerEventDescription(
    PointerEventType type) {
  return getPointerEventDescriptions()[static_cast<size_t>(type)];
}

PointerPath getPointerPath(PointerTarget target) {
  if (target == nullptr) {
    return nullptr;
  }
  auto path = std::vector<PointerTarget>{};
  while (target != nullptr) {
    auto parent = target->getParent();
    path.push_back(std::move(target));
    target = std::move(parent);
  }
  return std::make_shared<const std::vector<PointerTarget>>(std::move(path));
}

bool isPointerTargetConnected(const PointerTarget& target) {
  std::scoped_lock lock(EventEmitter::DispatchMutex());
  return isConnected(target);
}

std::vector<DerivedPointerEvent> derivePointerEvents(
    PointerState& state,
    const PointerStep& step) {
  std::scoped_lock lock(EventEmitter::DispatchMutex());
  return Derivation(state, step).run();
}

} // namespace facebook::react
