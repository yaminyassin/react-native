/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/PrivateGuard.h>

#include <memory>
#include <optional>
#include <string>

#if __has_include("FBReactNativeSpecJSI.h") // CocoaPod headers on Apple
#include "FBReactNativeSpecJSI.h"
#else
#include <FBReactNativeSpec/FBReactNativeSpecJSI.h>
#endif

#include <react/renderer/bridging/bridging.h>

namespace facebook::react {

/*
 * What JavaScript asks the shared pointer events backend.
 */
class NativePointerEvents : public NativePointerEventsCxxSpec<NativePointerEvents> {
 public:
  explicit NativePointerEvents(std::shared_ptr<CallInvoker> jsInvoker);

  void addEventListener(jsi::Runtime &rt, jsi::Value nativeNodeReference, const std::string &eventName);

  bool
  hasPointerCapture(jsi::Runtime &rt, std::optional<std::shared_ptr<const ShadowNode>> shadowNode, double pointerId);

  double
  setPointerCapture(jsi::Runtime &rt, std::optional<std::shared_ptr<const ShadowNode>> shadowNode, double pointerId);

  double releasePointerCapture(
      jsi::Runtime &rt,
      std::optional<std::shared_ptr<const ShadowNode>> shadowNode,
      double pointerId);

  double getMaxTouchPoints(jsi::Runtime &rt);
};

} // namespace facebook::react
