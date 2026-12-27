/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <folly/dynamic.h>
#include <jsi/jsi.h>
#include <react/renderer/components/view/PointerEvent.h>
#include <react/renderer/core/EventListener.h>
#include <react/renderer/core/RawEvent.h>
#include <react/renderer/core/ReactPrimitives.h>
#include <react/renderer/core/ShadowNode.h>
#include <react/renderer/graphics/Point.h>
#include <react/renderer/pointerevents/PointerSample.h>
#include <react/renderer/uimanager/UIManager.h>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace facebook::react {

/*
 * The part of a platform that Fantom plays for pointer input: it finds the views
 * under a point of a surface, and tells the shared pointer events backend what the
 * virtual devices do.
 */
class FantomPointerInput {
 public:
  /*
   * The root of the surface's current revision: the tree React committed last.
   */
  static std::shared_ptr<const ShadowNode> getCurrentRoot(const UIManager &uiManager, SurfaceId surfaceId);

  /*
   * Tags of the views under `point` in the tree below `root`, from the hit
   * view up to the root. Nodes that form no view are left out, as a platform
   * hit test leaves them out. Empty when the point hits nothing.
   *
   * `root` is the root of the mounted tree: what the platform has on screen,
   * which is behind the committed tree while mounting is paused.
   */
  static std::vector<Tag> findHitPath(const std::shared_ptr<const ShadowNode> &root, Point point);

  /*
   * The node with `tag` in the tree below `root`, or null.
   */
  static std::shared_ptr<const ShadowNode> findNodeByTag(const std::shared_ptr<const ShadowNode> &root, Tag tag);

  /*
   * Tells the shared pointer events backend what a pointer does. `target` is the
   * node under it, or null. `init` has the shape of a `PointerEventInit`.
   */
  void submitSample(
      const UIManager &uiManager,
      SurfaceId surfaceId,
      const std::shared_ptr<const ShadowNode> &target,
      bool isCancelled,
      const folly::dynamic &init);

  /*
   * Tells the backend what is under the pointers of a surface now that its views
   * changed.
   */
  void refreshPointers(const UIManager &uiManager, SurfaceId surfaceId);

 private:
  struct LastSample {
    SurfaceId surfaceId;
    PointerSample sample;
  };

  std::unordered_map<int, LastSample> lastSamples_;
};

/*
 * Records every event that reaches the UI manager's event listeners, with the
 * thread role that was current when it arrived.
 */
class FantomNativeEventLog {
 public:
  void start(UIManager &uiManager);
  void stop(UIManager &uiManager);

  void setThreadRole(std::string role);

  jsi::Array take(jsi::Runtime &runtime);

 private:
  struct Entry {
    std::string threadRole;
    std::string type;
    Tag tag;
    SurfaceId surfaceId;
    RawEvent::Category category;
    bool isUnique;
    SharedEventPayload payload;
  };

  struct State {
    std::vector<Entry> entries;
    std::string threadRole{"js"};
  };

  std::shared_ptr<State> state_{std::make_shared<State>()};
  std::shared_ptr<const EventListener> listener_;
};

} // namespace facebook::react
