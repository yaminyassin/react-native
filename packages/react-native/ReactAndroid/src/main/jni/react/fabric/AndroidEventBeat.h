/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <React/RendererCore.h>
#include <fbjni/NativeRunnable.h>
#include <react/timing/primitives.h>

#include "EventBeatManager.h"

namespace facebook::react {

/*
 * Sends the events that are waiting with every frame.
 *
 * Events of a commit, such as `onLayout`, do not have to wait for the frame.
 * They are sent as soon as JavaScript has nothing else to do and everything
 * that was committed is mounted:
 *
 *   JS   ┌────────┬─────────┬────────────┐         ┌──────────┐
 * thread─┤ commit │ effects │ early beat ├─────────┤ onLayout ├─▶
 *        └────────┴─────────┴─────┬──────┘         └────▲─────┘
 *   UI                            │      ┌───────┐      │
 * thread──────────────────────────┴──────▶ mount ├──────┴───────▶
 *                                        └───────┘
 *
 * Other events, such as touches, keep their frame. While one is waiting, the
 * events of a commit wait with it, so that all events stay in order. Events that
 * the early mount creates, such as the load start of an image, go with those of
 * the commit.
 */
class AndroidEventBeat : public EventBeat, public EventBeatManagerObserver {
 public:
  AndroidEventBeat(
      std::shared_ptr<OwnerBox> ownerBox,
      EventBeatManager *eventBeatManager,
      RuntimeScheduler &runtimeScheduler,
      jni::global_ref<jobject> javaUIManager);

  ~AndroidEventBeat() override;

  void tick() const override;

  void request() const override;

  using EventBeat::requestSynchronous;
  void requestSynchronous(Tag tag) const override;

 protected:
  void runBeatCallback(jsi::Runtime &runtime) const override;

  void scheduleEarlyBeat() const;

  /*
   * Returns whether events of a commit can be sent, because everything that was
   * committed is mounted. If not, Java mounts it before the next frame and then
   * calls `scheduleEarlyBeat`, or leaves it to the frame if there are view
   * commands. When it can't mount, the next frame has to send the events: this
   * returns `true` for a frame and `false` for an early beat.
   */
  virtual bool mountBeforeEvents(bool isFrame) const;

  virtual bool isOnJSThread() const;

  /*
   * Whether this is called by a mount that Java runs for `mountBeforeEvents`.
   */
  virtual bool isMountingBeforeFrame() const;

 private:
  void sendEvents(jsi::Runtime &runtime) const;

  EventBeatManager *eventBeatManager_;
  jni::global_ref<jobject> javaUIManager_;
  mutable jni::global_ref<jni::JNativeRunnable::javaobject> onMounted_;

  const bool isEarlyBeatEnabled_;

  /*
   * What is waiting for the beat: events from the JavaScript thread, which come
   * from a commit, and events from other threads, such as touches. The latter is
   * set on any thread, so it is atomic.
   */
  mutable bool hasCommitEvents_{false};
  mutable std::atomic<bool> hasOtherEvents_{false};

  /*
   * Whether a frame already left these events to the next one.
   */
  mutable bool isPostponed_{false};

  /*
   * How many early beats there were without a pause, and when events of a commit
   * were sent last.
   */
  mutable int earlyBeats_{0};
  mutable HighResTimeStamp lastCommitBeatTime_;
};

} // namespace facebook::react
