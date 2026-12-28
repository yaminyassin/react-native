/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/renderer/components/textinput/BaseTextInputProps.h>
#include <react/renderer/components/textinput/BaseTextInputShadowNode.h>
#include <react/renderer/components/textinput/TextInputEventEmitter.h>
#include <react/renderer/components/textinput/TextInputState.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/core/propsConversions.h>

namespace facebook::react {

class FantomTextInputProps : public BaseTextInputProps {
 public:
  FantomTextInputProps() = default;
  FantomTextInputProps(const PropsParserContext &context, const FantomTextInputProps &source, const RawProps &raw)
      : BaseTextInputProps(context, source, raw),
        secureTextEntry(convertRawProp(context, raw, "secureTextEntry", source.secureTextEntry, false))
  {
  }
  bool secureTextEntry{};
};

// NOLINTNEXTLINE(facebook-hte-CArray, modernize-avoid-c-arrays)
inline constexpr char FantomAndroidTextInputName[] = "AndroidTextInput";
// NOLINTNEXTLINE(facebook-hte-CArray, modernize-avoid-c-arrays)
inline constexpr char FantomSinglelineTextInputName[] = "RCTSinglelineTextInputView";
// NOLINTNEXTLINE(facebook-hte-CArray, modernize-avoid-c-arrays)
inline constexpr char FantomMultilineTextInputName[] = "RCTMultilineTextInputView";

template <const char *Name>
using FantomTextInputShadowNode =
    BaseTextInputShadowNode<Name, FantomTextInputProps, TextInputEventEmitter, TextInputState>;

template <const char *Name>
class FantomTextInputComponentDescriptor : public ConcreteComponentDescriptor<FantomTextInputShadowNode<Name>> {
 public:
  using Base = ConcreteComponentDescriptor<FantomTextInputShadowNode<Name>>;
  using Base::Base;

 protected:
  void adopt(ShadowNode &node) const override
  {
    Base::adopt(node);
    static_cast<FantomTextInputShadowNode<Name> &>(node).setTextLayoutManager(
        this->contextContainer_->template at<std::shared_ptr<TextLayoutManager>>("TextLayoutManager"));
  }
};

} // namespace facebook::react
