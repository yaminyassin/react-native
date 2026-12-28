/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "FantomPointerInput.h"

#include <react/renderer/core/LayoutableShadowNode.h>
#include <react/renderer/core/ShadowNodeFamily.h>
#include <react/renderer/core/ShadowNodeTraits.h>
#include <react/renderer/mounting/ShadowTree.h>
#include <react/renderer/mounting/ShadowTreeRegistry.h>
#include <react/renderer/pointerevents/PointerEventTree.h>
#include <react/renderer/pointerevents/PointerEventsBackend.h>

#include <algorithm>
#include <ranges>
#include <stdexcept>

namespace facebook::react {

namespace {

std::shared_ptr<const ShadowNode> findByTag(
    const std::shared_ptr<const ShadowNode>& node,
    Tag tag) {
  if (node->getTag() == tag) {
    return node;
  }
  for (const auto& child : node->getChildren()) {
    if (auto found = findByTag(child, tag)) {
      return found;
    }
  }
  return nullptr;
}

bool hasNativeView(const ShadowNode& node) {
  auto traits = node.getTraits();
  return traits.check(ShadowNodeTraits::Trait::FormsView) ||
      traits.check(ShadowNodeTraits::Trait::RootNodeKind);
}

double numberOr(const folly::dynamic& init, const char* key, double fallback) {
  auto it = init.find(key);
  return it == init.items().end() || it->second.isNull()
      ? fallback
      : it->second.asDouble();
}

bool boolOr(const folly::dynamic& init, const char* key, bool fallback) {
  auto it = init.find(key);
  return it == init.items().end() || it->second.isNull() ? fallback
                                                         : it->second.asBool();
}

W3CPointerEvent createSampleEvent(const folly::dynamic& init) {
  auto event = W3CPointerEvent{};
  event.pointerId = static_cast<int>(numberOr(init, "pointerId", 0));
  event.pointerType = init.getDefault("pointerType", "mouse").asString();
  event.buttons = static_cast<int>(numberOr(init, "buttons", 0));
  event.clientPoint = Point{
      .x = static_cast<Float>(numberOr(init, "clientX", 0)),
      .y = static_cast<Float>(numberOr(init, "clientY", 0))};
  event.screenPoint = Point{
      .x = static_cast<Float>(numberOr(init, "screenX", event.clientPoint.x)),
      .y = static_cast<Float>(numberOr(init, "screenY", event.clientPoint.y))};
  event.width = static_cast<Float>(numberOr(init, "width", 1));
  event.height = static_cast<Float>(numberOr(init, "height", 1));
  event.pressure =
      static_cast<Float>(numberOr(init, "pressure", event.pressure));
  event.tangentialPressure =
      static_cast<Float>(numberOr(init, "tangentialPressure", 0));
  event.twist = static_cast<int>(numberOr(init, "twist", 0));
  event.persistentDeviceId =
      static_cast<int>(numberOr(init, "persistentDeviceId", 0));
  event.altitudeAngle =
      static_cast<Float>(numberOr(init, "altitudeAngle", event.altitudeAngle));
  event.azimuthAngle = static_cast<Float>(numberOr(init, "azimuthAngle", 0));
  event.ctrlKey = boolOr(init, "ctrlKey", false);
  event.shiftKey = boolOr(init, "shiftKey", false);
  event.altKey = boolOr(init, "altKey", false);
  event.metaKey = boolOr(init, "metaKey", false);
  event.timeStamp =
      HighResTimeStamp::fromDOMHighResTimeStamp(numberOr(init, "timeStamp", 0));
  for (const auto& item :
       init.getDefault("coalescedEvents", folly::dynamic::array())) {
    event.coalescedEvents.push_back(createSampleEvent(item));
  }
  for (const auto& item :
       init.getDefault("predictedEvents", folly::dynamic::array())) {
    event.predictedEvents.push_back(createSampleEvent(item));
  }
  return event;
}

/*
 * Where a point of a surface is in a node, relative to its border box. A
 * platform knows it from its views.
 */
Point getTargetPoint(
    const UIManager& uiManager,
    const std::shared_ptr<const ShadowNode>& target,
    Point clientPoint) {
  auto point = getOffsetPoint(uiManager, target->getFamily(), clientPoint);
  if (auto view = dynamic_cast<const LayoutableShadowNode*>(target.get())) {
    auto borderWidth = view->getLayoutMetrics().borderWidth;
    point += {.x = borderWidth.left, .y = borderWidth.top};
  }
  return point;
}

/*
 * The topmost node with a native view at a point, as Android and iOS find it.
 * They do not know a node that was flattened away: its children are in the view
 * around it. `point` is in the coordinate system of the frame of `node`.
 */
std::shared_ptr<const ShadowNode> findNativeView(
    const std::shared_ptr<const ShadowNode>& node,
    Point point) {
  auto view = dynamic_cast<const LayoutableShadowNode*>(node.get());
  if (view == nullptr) {
    return nullptr;
  }
  const auto& layoutMetrics = view->getLayoutMetrics();
  const auto& frame = layoutMetrics.frame;
  auto center = frame.getCenter();
  point = applyInverseTransform(point - center, view->getTransform()) + center;
  auto isInside = [&](const Rect& rect) {
    return point.x >= rect.getMinX() && point.x < rect.getMaxX() &&
        point.y >= rect.getMinY() && point.y < rect.getMaxY();
  };
  if (layoutMetrics.displayType == DisplayType::None ||
      !isInside(layoutMetrics.getOverflowInsetFrame())) {
    return nullptr;
  }

  if (view->canChildrenBeTouchTarget()) {
    auto children = node->getChildren();
    std::ranges::stable_sort(children, [](const auto& lhs, const auto& rhs) {
      return lhs->getOrderIndex() < rhs->getOrderIndex();
    });
    auto childPoint = point - frame.origin -
        view->getContentOriginOffset(/* includeTransform */ false);
    for (const auto& child : std::views::reverse(children)) {
      if (auto result = findNativeView(child, childPoint)) {
        return result;
      }
    }
  }
  return hasNativeView(*node) && view->canBeTouchTarget() && isInside(frame)
      ? node
      : nullptr;
}

} // namespace

std::shared_ptr<const ShadowNode> FantomPointerInput::getCurrentRoot(
    const UIManager& uiManager,
    SurfaceId surfaceId) {
  std::shared_ptr<const ShadowNode> root;
  uiManager.getShadowTreeRegistry().visit(
      surfaceId, [&root](const ShadowTree& shadowTree) {
        root = shadowTree.getCurrentRevision().rootShadowNode;
      });
  return root;
}

std::vector<Tag> FantomPointerInput::findHitPath(
    const std::shared_ptr<const ShadowNode>& root,
    Point point) {
  if (root == nullptr) {
    return {};
  }
  auto hit = findNativeView(root, point);
  if (hit == nullptr) {
    return {};
  }
  auto path = std::vector<Tag>{hit->getTag()};
  auto ancestors = hit->getFamily().getAncestors(*root);
  for (auto it = ancestors.rbegin(); it != ancestors.rend(); it++) {
    const ShadowNode& ancestor = it->first.get();
    if (hasNativeView(ancestor)) {
      path.push_back(ancestor.getTag());
    }
  }
  return path;
}

std::shared_ptr<const ShadowNode> FantomPointerInput::findNodeByTag(
    const std::shared_ptr<const ShadowNode>& root,
    Tag tag) {
  return root == nullptr ? nullptr : findByTag(root, tag);
}

void FantomPointerInput::submitSample(
    const UIManager& uiManager,
    SurfaceId surfaceId,
    const std::shared_ptr<const ShadowNode>& target,
    bool isCancelled,
    const folly::dynamic& init) {
  auto backend = uiManager.getPointerEventsBackend();
  if (backend == nullptr) {
    throw std::runtime_error(
        "The shared pointer events backend is off. Set `enableSharedPointerEventsBackend:true` in `@fantom_flags`.");
  }
  auto sample = PointerSample{
      .event = createSampleEvent(init),
      .target = target != nullptr ? target->getFamilyShared() : nullptr,
      .isDirect = boolOr(init, "isDirect", false),
      .canHover = boolOr(init, "canHover", true),
      .isCancelled = isCancelled};

  if (target != nullptr) {
    sample.targetPoint =
        getTargetPoint(uiManager, target, sample.event.clientPoint);
  }

  auto pointerId = sample.event.pointerId;
  // Browsers do not look for what is under a finger that rests.
  if (isCancelled || target == nullptr || !sample.canHover) {
    lastSamples_.erase(pointerId);
  } else {
    lastSamples_.insert_or_assign(
        pointerId, LastSample{.surfaceId = surfaceId, .sample = sample});
  }
  // Platforms do not look for the target when nothing needs it.
  sample.isTargetKnown = backend->needsTarget(pointerId, sample.event.buttons);
  backend->handleSample(std::move(sample));
}

void FantomPointerInput::refreshPointers(
    const UIManager& uiManager,
    SurfaceId surfaceId) {
  auto backend = uiManager.getPointerEventsBackend();
  auto root = getCurrentRoot(uiManager, surfaceId);
  for (const auto& [pointerId, last] : lastSamples_) {
    if (last.surfaceId == surfaceId) {
      auto sample = last.sample;
      auto path = findHitPath(root, sample.event.clientPoint);
      if (path.empty()) {
        sample.target = nullptr;
      } else {
        auto target = findNodeByTag(root, path.front());
        sample.target = target->getFamilyShared();
        sample.targetPoint =
            getTargetPoint(uiManager, target, sample.event.clientPoint);
      }
      sample.event.coalescedEvents.clear();
      sample.event.predictedEvents.clear();
      backend->handleSample(std::move(sample));
    }
  }
}

namespace {

/*
 * An event of the shared pointer events backend whose target is the root has no
 * `eventTarget`.
 */
Tag getEventTargetTag(const RawEvent& rawEvent) {
  if (rawEvent.eventTarget != nullptr) {
    return rawEvent.eventTarget->getTag();
  }
  auto family = rawEvent.shadowNodeFamily.lock();
  return family != nullptr ? family->getTag() : -1;
}

SurfaceId getEventSurfaceId(const RawEvent& rawEvent) {
  if (rawEvent.eventTarget != nullptr) {
    return rawEvent.eventTarget->getSurfaceId();
  }
  auto family = rawEvent.shadowNodeFamily.lock();
  return family != nullptr ? family->getSurfaceId() : -1;
}

} // namespace

void FantomNativeEventLog::start(UIManager& uiManager) {
  if (listener_ != nullptr) {
    return;
  }
  listener_ = std::make_shared<const EventListener>(
      [state = state_](const RawEvent& rawEvent) {
        state->entries.push_back(
            Entry{
                .threadRole = state->threadRole,
                .type = rawEvent.type,
                .tag = getEventTargetTag(rawEvent),
                .surfaceId = getEventSurfaceId(rawEvent),
                .category = rawEvent.category,
                .isUnique = rawEvent.isUnique,
                .payload = rawEvent.eventPayload,
            });
        return false;
      });
  uiManager.addEventListener(listener_);
}

void FantomNativeEventLog::stop(UIManager& uiManager) {
  if (listener_ == nullptr) {
    return;
  }
  uiManager.removeEventListener(listener_);
  listener_ = nullptr;
  state_->entries.clear();
}

void FantomNativeEventLog::setThreadRole(std::string role) {
  state_->threadRole = std::move(role);
}

jsi::Array FantomNativeEventLog::take(jsi::Runtime& runtime) {
  auto entries = std::move(state_->entries);
  state_->entries.clear();

  auto result = jsi::Array(runtime, entries.size());
  size_t index = 0;
  for (const auto& entry : entries) {
    auto object = jsi::Object(runtime);
    object.setProperty(runtime, "thread", entry.threadRole);
    object.setProperty(runtime, "type", entry.type);
    object.setProperty(runtime, "target", entry.tag);
    object.setProperty(runtime, "surfaceId", entry.surfaceId);
    object.setProperty(runtime, "category", static_cast<int>(entry.category));
    object.setProperty(runtime, "isUnique", entry.isUnique);
    if (entry.payload != nullptr &&
        entry.payload->getType() == EventPayloadType::PointerEvent) {
      object.setProperty(
          runtime, "pointerEvent", entry.payload->asJSIValue(runtime));
      // The time of the sample the event was derived from: the events of one
      // sample share it.
      object.setProperty(
          runtime,
          "timeStamp",
          static_cast<const PointerEvent&>(*entry.payload)
              .timeStamp.toDOMHighResTimeStamp());
    }
    result.setValueAtIndex(runtime, index++, std::move(object));
  }
  return result;
}

} // namespace facebook::react
