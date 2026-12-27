/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <React/RendererCore.h>
#include <React/Timing.h>
#include <jsi/jsi.h>
#include <react/renderer/uimanager/UIManagerCommitHook.h>

#include <atomic>
#include <cstdint>
#include <functional>
#include <list>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include "PointerSample.h"

namespace facebook::react {

class UIManager;
struct DerivedPointerEvent;
struct PointerState;
struct PointerStep;
enum class PointerEventType : uint8_t;

/*
 * The one processor of pointer events, for every platform.
 *
 * A platform calls `handleSample()` with what a pointer measures. The backend
 * derives the W3C pointer events at once and tells native listeners. The same
 * events wait in a queue until JavaScript hears them.
 *
 * Until then a handler can capture the pointer or remove nodes, which changes
 * the events that come after. The events that wait are derived again then, so
 * JavaScript hears what a browser would send, however late it is. Only what is
 * under the pointer stays what the platform said.
 */
class PointerEventsBackend final : public UIManagerCommitHook {
 public:
  PointerEventsBackend(
      std::weak_ptr<const UIManager> uiManager,
      EventDispatcher::Weak eventDispatcher,
      std::weak_ptr<EventLogger> eventLogger);
  ~PointerEventsBackend() noexcept override;

  /*
   * Takes the input of a platform, on its UI thread. A sample at the same place
   * on the screen as the one before tells what is under the pointer now, after
   * the views changed or the window moved.
   */
  void handleSample(PointerSample &&sample);

  /*
   * Whether anything depends on what is under a pointer with these buttons.
   * Nothing does while they stay the same, a node captures the pointer and
   * JavaScript has heard all events, so that no handler can end the capture
   * before the next one. A platform asks on its UI thread before each sample.
   */
  bool needsTarget(int pointerId, int buttons);

  /*
   * Whether `touchAction` lets a view of the platform scroll with a pointer that
   * moved by `distance` since it was pressed, or zoom with it. A `distance` of 0
   * asks for every direction. A platform asks on its UI thread, before the view
   * begins to. The nodes from the one that was pressed up to the view count,
   * with the values they had then.
   * https://www.w3.org/TR/pointerevents3/#the-touch-action-css-property
   */
  bool canPan(int pointerId, Tag viewTag, Point distance) const;
  bool canZoom(int pointerId, Tag viewTag) const;

  /*
   * The node of the whole surface. Null when the surface has stopped.
   */
  PointerTarget getRoot(SurfaceId surfaceId) const;

  /*
   * `navigator.maxTouchPoints`. A platform sets it when it starts.
   */
  void setMaxTouchPoints(int maxTouchPoints);
  int getMaxTouchPoints() const;

#pragma mark - JavaScript thread

  using DispatchToJavaScript = std::function<void(
      EventTarget *eventTarget,
      const std::string &type,
      ReactEventPriority priority,
      const EventPayload &payload,
      HighResTimeStamp timeStamp)>;

  /*
   * Sends the events that wait to JavaScript, up to the entry of the event queue
   * that has the given payload.
   */
  void dispatchEvents(jsi::Runtime &runtime, const EventPayload &payload, const DispatchToJavaScript &dispatch);

  enum class CaptureResult : uint8_t { Success, PointerNotFound, NodeNotConnected };

  /*
   * https://www.w3.org/TR/pointerevents3/#extensions-to-the-element-interface
   */
  CaptureResult setPointerCapture(int pointerId, const PointerTarget &node);
  CaptureResult releasePointerCapture(int pointerId, const PointerTarget &node);
  bool hasPointerCapture(int pointerId, const PointerTarget &node) const;

  /*
   * Something listens to an event, like `topPointerDown`, that is not a prop.
   * `node` is empty when it listens to all nodes, like `window`.
   */
  void addEventListener(const PointerTarget &node, const std::string &eventName);

#pragma mark - UIManagerCommitHook

  void commitHookWasRegistered(const UIManager & /*uiManager*/) noexcept override {}
  void commitHookWasUnregistered(const UIManager & /*uiManager*/) noexcept override {}
  void shadowTreeDidCommit(
      const ShadowTree &shadowTree,
      const RootShadowNode::Shared &rootShadowNode,
      const std::vector<const LayoutableShadowNode *> &affectedLayoutableNodes) noexcept override;

 private:
  struct DeepestTarget;
  struct MoveListeners;
  struct Pointer;
  struct Press;
  struct WaitingStep;

  PointerTarget findDeepestTarget(const UIManager &uiManager, const PointerTarget &platformTarget, Point point);
  std::shared_ptr<Pointer> findPointer(int pointerId, PointerState Pointer::*state) const;
  std::shared_ptr<Pointer> findOrCreatePointer(const PointerSample &sample);
  std::vector<PointerStep> createSteps(const UIManager &uiManager, Pointer &pointer, PointerSample &&sample);
  bool
  mergeIntoWaitingStep(const Pointer &pointer, const PointerStep &step, const std::vector<DerivedPointerEvent> &events);
  void updateLatestStates();
  std::optional<WaitingStep> takeWaitingStep(uint64_t lastNumber);
  const MoveListeners &getMoveListeners(const PointerTarget &target);
  bool isHeard(const std::vector<DerivedPointerEvent> &events);
  bool hasListener(PointerEventType type, const PointerTarget &target) const;
  int countListeningTargets(PointerEventType type, PointerTarget target, bool isOneEnough = false) const;
  W3CPointerEvent createPayload(const UIManager &uiManager, const PointerStep &step, const DerivedPointerEvent &event)
      const;

  const std::weak_ptr<const UIManager> uiManager_;
  const EventDispatcher::Weak eventDispatcher_;
  const std::weak_ptr<EventLogger> eventLogger_;
  std::atomic<int> maxTouchPoints_{0};

  /*
   * Changes whenever the steps that wait can have other events than before, or
   * something new listens.
   */
  std::atomic<uint64_t> revision_{0};
  std::atomic<uint64_t> globalListeners_{0};

  /*
   * What a node of the platform had at a point last. Only for the UI thread.
   */
  std::unique_ptr<DeepestTarget> lastFound_;

  /* Protects everything below. */
  mutable std::mutex mutex_;
  std::vector<std::shared_ptr<Pointer>> pointers_;
  std::list<WaitingStep> waitingSteps_;
  uint64_t lastStepNumber_{0};
  uint64_t derivedRevision_{0};
  bool isDispatching_{false};

  /* Of the node that was asked for last. */
  std::unique_ptr<MoveListeners> moveListeners_;

  /* Of all primary pointers. */
  std::shared_ptr<Press> lastPress_;
};

} // namespace facebook::react
