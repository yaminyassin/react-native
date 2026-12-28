/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <React/RendererCore.h>

#include "W3CPointerEvent.h"

namespace facebook::react {

/*
 * What is true about one pointer at one moment. It is all that a platform
 * reports: which events follow from it is the same on every platform.
 */
struct PointerSample {
  /*
   * The values of the pointer. `pointerId` must be unique among all pointers
   * that are active in the app. Leave `pressure` at NaN when the hardware does
   * not measure it.
   *
   * Not `button`, `detail`, `isPrimary`, `offsetPoint`, `tiltX`, `tiltY` and
   * what the backend fills in: all of that follows from the samples.
   */
  W3CPointerEvent event;

  /*
   * The deepest node under the pointer: the one of a view, or the root where no
   * view is. Null when the pointer is outside of the surface.
   */
  PointerTarget target;

  /*
   * Where the pointer is in the target, relative to its border box. Only the
   * platform knows where an animation has moved a view.
   */
  Point targetPoint;

  /*
   * Whether `target` says what is under the pointer. To find it takes a platform
   * more time than all the rest, and a finger that drags does not need it: see
   * `PointerEventsBackend::needsTarget()`.
   */
  bool isTargetKnown{true};

  /*
   * Whether the pointer acts on what is under it directly, like a finger or a
   * pen on a screen. The specification captures such a pointer when it goes
   * down.
   */
  bool isDirect{false};

  /*
   * Whether the pointer can be over something that it does not touch, like a
   * mouse. A finger on a screen is gone when it is released.
   */
  bool canHover{true};

  /*
   * Whether there is no more input from the pointer, for example because the
   * platform scrolls with it, or because the mouse was disconnected.
   */
  bool isCancelled{false};
};

} // namespace facebook::react
