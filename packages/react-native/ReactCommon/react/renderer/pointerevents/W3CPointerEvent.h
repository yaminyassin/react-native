/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <React/RendererCore.h>
#include <React/View.h>

#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace facebook::react {

class UIManager;

/*
 * The node that a pointer is on.
 */
using PointerTarget = std::shared_ptr<const ShadowNodeFamily>;

/*
 * A `PointerEvent` with everything the specification defines.
 * https://www.w3.org/TR/pointerevents3/#pointerevent-interface
 */
struct W3CPointerEvent final : public PointerEvent {
  W3CPointerEvent();

  /*
   * The orientation of a pen, in radians. `tiltX` and `tiltY` follow from it. A
   * platform that measures the tilt has to convert it first.
   * https://www.w3.org/TR/pointerevents3/#converting-between-tiltx-tilty-and-altitudeangle-azimuthangle
   */
  Float altitudeAngle;
  Float azimuthAngle{0};

  /* Identifies the device across sessions. 0 when unknown. */
  int persistentDeviceId{0};

  /*
   * When several moves were merged into this event: all of them, the oldest
   * first. The last one has the values of this event. And where the platform
   * expects the pointer next.
   */
  std::vector<W3CPointerEvent> coalescedEvents;
  std::vector<W3CPointerEvent> predictedEvents;

#pragma mark - What the backend fills in

  /* How far the pointer moved on the screen since the last event. */
  Point movement{};

  PointerTarget target;

  /* Whether the event is for the document of `target`, the root of a surface. */
  bool isForDocument{false};

  /*
   * The other node of a boundary event. Only set for the JavaScript runtime of
   * React.
   */
  PointerTarget relatedTarget;

  /*
   * How many targets, from `target` up, can have a listener in JavaScript. Only
   * set for the JavaScript runtime of React, which then leaves out the others.
   */
  int listeningTargetCount{0};

  /*
   * Knows the layout of `target`. Empty when `offsetPoint` is set. It rarely is:
   * few listeners need it, and it takes a walk through the shadow tree.
   */
  std::weak_ptr<const UIManager> uiManager;

#pragma mark - Methods

  /*
   * `clientPoint` relative to the padding edge of `target`, in its own
   * coordinate system.
   */
  Point getOffsetPoint() const;

  jsi::Value asJSIValue(jsi::Runtime &runtime) const override;
  std::optional<double> extractValue(const std::vector<std::string> &path) const override;
};

} // namespace facebook::react
