/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <jsi/jsi.h>
#include <react/featureflags/ReactNativeFeatureFlags.h>
#include <react/renderer/core/EventBeat.h>
#include <react/renderer/runtimescheduler/RuntimeScheduler.h>
#include <react/renderer/uimanager/primitives.h>

#include "AndroidEventBeat.h"
#include "JFabricUIManager.h"

namespace facebook::react {

namespace {

// A component that changes its layout in every `onLayout` never stops. After
// this many early beats without a pause between the events and the next commit,
// its events come with the frame again, so it uses no more CPU than before.
constexpr int MAX_EARLY_BEATS = 10;
constexpr auto EARLY_BEATS_PAUSE = HighResDuration::fromMilliseconds(50);

} // namespace

AndroidEventBeat::AndroidEventBeat(
    std::shared_ptr<OwnerBox> ownerBox,
    EventBeatManager* eventBeatManager,
    RuntimeScheduler& runtimeScheduler,
    jni::global_ref<jobject> javaUIManager)
    : EventBeat(std::move(ownerBox), runtimeScheduler),
      eventBeatManager_(eventBeatManager),
      javaUIManager_(std::move(javaUIManager)),
      // The legacy scheduler can't be used from the UI thread, and it hands
      // over commits before their effects run.
      isEarlyBeatEnabled_(
          ReactNativeFeatureFlags::enableImmediateLayoutEventBeatAndroid() &&
          ReactNativeFeatureFlags::enableBridgelessArchitecture()) {
  eventBeatManager->addObserver(*this);
}

AndroidEventBeat::~AndroidEventBeat() {
  eventBeatManager_->removeObserver(*this);
}

void AndroidEventBeat::tick() const {
  induce();
}

void AndroidEventBeat::request() const {
  const bool isCommitEvent = isEarlyBeatEnabled_ && isOnJSThread();
  // What the early mount itself creates is sent with the events of the commit.
  if (isEarlyBeatEnabled_ && !isCommitEvent && !isMountingBeforeFrame()) {
    hasOtherEvents_ = true;
  }

  bool alreadyRequested = isEventBeatRequested_;
  EventBeat::request();
  if (!alreadyRequested) {
    // Notifies java side that an event will be dispatched (e.g. LayoutEvent)
    static auto onRequestEventBeat =
        JFabricUIManager::javaClassStatic()->getMethod<void()>(
            "onRequestEventBeat");
    onRequestEventBeat(javaUIManager_);
  }

  if (isCommitEvent && !hasCommitEvents_) {
    hasCommitEvents_ = true;
    if (runtimeScheduler_.now() - lastCommitBeatTime_ > EARLY_BEATS_PAUSE) {
      earlyBeats_ = 0;
    }
    scheduleEarlyBeat();
  }
}

void AndroidEventBeat::requestSynchronous(Tag tag) const {
  // Only a frame can send it synchronously, also if the early mount asks.
  hasOtherEvents_ = true;
  EventBeat::requestSynchronous(tag);
}

void AndroidEventBeat::scheduleEarlyBeat() const {
  // With this priority the events come after the effects of the commit and the
  // renders they ask for. A commit is handed over to Java at the end of its
  // task, so before this one as well.
  runtimeScheduler_.scheduleTask(
      SchedulerPriority::LowPriority,
      [this, ownerBox = ownerBox_](jsi::Runtime& runtime) {
        auto owner = ownerBox->owner.lock();
        if (!owner) {
          return;
        }

        // Other events keep their frame. While one is waiting, the events of
        // the commit wait with it, so that all of them stay in order.
        if (hasCommitEvents_ && !hasOtherEvents_ &&
            earlyBeats_ < MAX_EARLY_BEATS &&
            mountBeforeEvents(/* isFrame */ false)) {
          earlyBeats_++;
          sendEvents(runtime);
        }
      });
}

void AndroidEventBeat::runBeatCallback(jsi::Runtime& runtime) const {
  // The frame might have come between a commit and its mount. If nothing else
  // is waiting, leave the events to the early beat, or to the next frame if
  // that comes first.
  if (hasCommitEvents_ && !hasOtherEvents_ && !isPostponed_ &&
      !mountBeforeEvents(/* isFrame */ true)) {
    isPostponed_ = true;
    request();
    return;
  }

  sendEvents(runtime);
}

void AndroidEventBeat::sendEvents(jsi::Runtime& runtime) const {
  if (hasCommitEvents_) {
    lastCommitBeatTime_ = runtimeScheduler_.now();
  }
  isPostponed_ = false;
  hasCommitEvents_ = false;
  hasOtherEvents_ = false;
  EventBeat::runBeatCallback(runtime);
}

bool AndroidEventBeat::mountBeforeEvents(bool isFrame) const {
  if (!onMounted_) {
    onMounted_ = jni::make_global(
        jni::JNativeRunnable::newObjectCxxArgs([this, ownerBox = ownerBox_]() {
          if (auto owner = ownerBox->owner.lock()) {
            scheduleEarlyBeat();
          }
        }));
  }

  static auto mountBeforeEvents =
      JFabricUIManager::javaClassStatic()
          ->getMethod<jboolean(jboolean, jni::JRunnable::javaobject)>(
              "mountBeforeEvents");
  return mountBeforeEvents(
             javaUIManager_,
             static_cast<jboolean>(isFrame),
             onMounted_.get()) != 0u;
}

bool AndroidEventBeat::isOnJSThread() const {
  static auto isOnJSThread =
      JFabricUIManager::javaClassStatic()->getMethod<jboolean()>(
          "isOnJSThread");
  static thread_local bool onJSThread = isOnJSThread(javaUIManager_) != 0u;
  return onJSThread;
}

bool AndroidEventBeat::isMountingBeforeFrame() const {
  static auto isMountingBeforeFrame =
      JFabricUIManager::javaClassStatic()->getMethod<jboolean()>(
          "isMountingBeforeFrame");
  return isMountingBeforeFrame(javaUIManager_) != 0u;
}

} // namespace facebook::react
