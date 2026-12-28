/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/UmbrellaGuard.h>

#include <react/renderer/core/Props.h>
#include <react/renderer/core/PropsParserContext.h>
#include <react/renderer/core/RawProps.h>
#include <react/renderer/core/RawPropsKeyMap.h>
#include <react/renderer/core/RawPropsPrimitives.h>
#include <react/renderer/core/RawValue.h>
#include <mutex>
#include <string_view>

namespace facebook::react {

/*
 * Specialized (to a particular type of Props) parser that provides the most
 * efficient access to `RawProps` content.
 */
class RawPropsParser final {
 public:
  /*
   * Default constructor.
   * To be used by `ConcreteComponentDescriptor` only.
   */
  RawPropsParser() = default;
  [[deprecated]] explicit RawPropsParser(bool /* ignored */) : RawPropsParser() {}

  /*
   * Sets the type of the props to parse. The parser reads the keys of this type
   * when it parses for the first time, because apps register many components
   * that they never render.
   * To be used by `ConcreteComponentDescriptor` only.
   */
  template <typename PropsT>
  void prepare() noexcept
  {
    static_assert(std::is_base_of<Props, PropsT>::value, "PropsT must be a descendant of Props");
    if (constructProps_ == nullptr) {
      constructProps_ = [](const PropsParserContext &context, const RawProps &rawProps) noexcept {
        PropsT(context, {}, rawProps);
      };
    }
  }

 private:
  friend class ComponentDescriptor;
  template <class ShadowNodeT>
  friend class ConcreteComponentDescriptor;
  friend class RawProps;

  /*
   * To be used by `RawProps` only.
   */
  void preparse(const RawProps &rawProps) const noexcept;

  /*
   * Finds out which keys the props type reads, and in which order.
   */
  void readKeys() const noexcept;

  /*
   * To be used by `RawProps` only.
   */
  const RawValue *at(const RawProps &rawProps, std::string_view key) const noexcept;

  mutable std::vector<std::string_view> keys_{};
  mutable RawPropsKeyMap nameToIndex_{};
  mutable bool ready_{false};

  /*
   * `std::once_flag` can be neither copied nor moved, but a parser is moved into
   * its `ComponentDescriptor`. The new parser gets a new flag.
   */
  struct OnceFlag {
    OnceFlag() = default;
    OnceFlag(const OnceFlag & /*other*/) noexcept {}
    std::once_flag value;
  };

  void (*constructProps_)(const PropsParserContext &context, const RawProps &rawProps) noexcept = nullptr;
  mutable OnceFlag readKeysOnce_;
};

} // namespace facebook::react
