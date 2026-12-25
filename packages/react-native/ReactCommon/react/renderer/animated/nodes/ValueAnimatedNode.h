/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <react/cxxstableapi/PrivateGuard.h>

/*
 * Adapted from react-native-windows under the MIT license.
 */

#pragma once

#include "AnimatedNode.h"

#include <cmath>
#include <limits>
#include <vector>

namespace facebook::react {

using ValueListenerCallback = std::function<void(double)>;

class ValueAnimatedNode : public AnimatedNode {
 public:
  ValueAnimatedNode(Tag tag, const folly::dynamic &config, NativeAnimatedNodesManager &manager);
  double getValue() const noexcept;
  double getRawValue() const noexcept;
  bool setRawValue(double value) noexcept;
  double getOffset() const noexcept;
  bool setOffset(double offset) noexcept;
  void flattenOffset() noexcept;
  void extractOffset() noexcept;
  void setValueListener(ValueListenerCallback &&callback) noexcept;

  bool getIsColorValue() const noexcept
  {
    return isColorValue_;
  }

  // Whether an update can have an effect although no input changed: a platform
  // color depends on the appearance, and NaN is sent to the listener each time.
  bool needsUpdateWithSameInput() const noexcept
  {
    return isPlatformColorValue_ || std::isnan(value_);
  }

  // Called when the children are about to be updated with this node's value.
  // Returns whether it differs from the value they were last updated with.
  bool publishValue() noexcept;

 protected:
  bool isColorValue_{false};
  bool isPlatformColorValue_{false};

 private:
  void onValueUpdate() noexcept;

  double value_{0.0};
  double offset_{0.0};
  double publishedValue_{std::numeric_limits<double>::quiet_NaN()};
  ValueListenerCallback valueListener_{};
};

class OperatorAnimatedNode : public ValueAnimatedNode {
 public:
  OperatorAnimatedNode(Tag tag, const folly::dynamic &config, NativeAnimatedNodesManager &manager);

 protected:
  std::vector<Tag> inputNodes_{};
};

} // namespace facebook::react
