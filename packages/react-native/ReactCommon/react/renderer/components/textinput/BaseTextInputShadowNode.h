/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <glog/logging.h>

#include <React/RendererCore.h>
#include <React/Utils.h>
#include <React/View.h>
#include <react/renderer/attributedstring/AttributedString.h>
#include <react/renderer/attributedstring/AttributedStringBox.h>
#include <react/renderer/components/text/BaseTextShadowNode.h>
#include <react/renderer/components/textinput/BaseTextInputProps.h>
#include <react/renderer/components/textinput/TextInputState.h>
#include <react/renderer/textlayoutmanager/TextLayoutContext.h>
#include <react/renderer/textlayoutmanager/TextLayoutManager.h>
#include <react/renderer/textlayoutmanager/TextLayoutManagerExtended.h>

namespace facebook::react {

inline ShadowView shadowViewFromShadowNode(const ShadowNode &shadowNode)
{
  auto shadowView = ShadowView{shadowNode};
  // Clearing `props` and `state` (which we don't use) allows avoiding retain
  // cycles.
  shadowView.props = nullptr;
  shadowView.state = nullptr;
  return shadowView;
}

/*
 * Base `ShadowNode` for <TextInput> component.
 */
template <const char *concreteComponentName, typename ViewPropsT, typename ViewEventEmitterT, typename StateDataT>
class BaseTextInputShadowNode
    : public ConcreteViewShadowNode<concreteComponentName, ViewPropsT, ViewEventEmitterT, StateDataT>,
      public BaseTextShadowNode {
 public:
  using BaseShadowNode = ConcreteViewShadowNode<concreteComponentName, ViewPropsT, ViewEventEmitterT, StateDataT>;

  using BaseShadowNode::ConcreteViewShadowNode;

  static constexpr ShadowNodeTraits BaseTraits()
  {
    auto traits = BaseShadowNode::BaseTraits();
    traits.set(ShadowNodeTraits::Trait::LeafYogaNode);
    traits.set(ShadowNodeTraits::Trait::MeasurableYogaNode);
    traits.set(ShadowNodeTraits::Trait::BaselineYogaNode);
    return traits;
  }

  /*
   * Associates a shared `TextLayoutManager` with the node.
   * `TextInputShadowNode` uses the manager to measure text content
   * and construct `TextInputState` objects.
   */
  void setTextLayoutManager(std::shared_ptr<const TextLayoutManager> textLayoutManager)
  {
    Sealable::ensureUnsealed();
    textLayoutManager_ = std::move(textLayoutManager);
  }

 protected:
  Size measureContent(const LayoutContext &layoutContext, const LayoutConstraints &layoutConstraints) const override
  {
    const auto &props = BaseShadowNode::getConcreteProps();
    auto textConstraints = getTextConstraints(layoutConstraints);

    TextLayoutContext textLayoutContext{
        .pointScaleFactor = layoutContext.pointScaleFactor,
        .surfaceId = BaseShadowNode::getSurfaceId(),
    };
    auto textSize = textLayoutManager_
                        ->measure(
                            attributedStringBoxToMeasure(layoutContext),
                            props.paragraphAttributes,
                            textLayoutContext,
                            textConstraints)
                        .size;

    return layoutConstraints.clamp(textSize);
  }

  void layout(LayoutContext layoutContext) override
  {
    updateStateIfNeeded(layoutContext);
    BaseShadowNode::layout(layoutContext);
  }

  Float baseline(const LayoutContext &layoutContext, Size size) const override
  {
    const auto &props = BaseShadowNode::getConcreteProps();
    auto attributedString = getAttributedString(layoutContext);

    if (attributedString.isEmpty()) {
      attributedString = getPlaceholderAttributedString(layoutContext);
    }

    // Yoga expects a baseline relative to the Node's border-box edge instead of
    // the content, so we need to adjust by the padding and border widths, which
    // have already been set by the time of baseline alignment
    auto top = YGNodeLayoutGetBorder(&(YogaLayoutableShadowNode::yogaNode_), YGEdgeTop) +
        YGNodeLayoutGetPadding(&(YogaLayoutableShadowNode::yogaNode_), YGEdgeTop);

    AttributedStringBox attributedStringBox{attributedString};

    if constexpr (TextLayoutManagerExtended::supportsLineMeasurement()) {
      auto lines = TextLayoutManagerExtended(*textLayoutManager_)
                       .measureLines(attributedStringBox, props.paragraphAttributes, size);
      return LineMeasurement::baseline(lines) + top;
    } else {
      LOG(WARNING) << "Baseline alignment is not supported by the current platform";
      return top;
    }
  }

  /*
   * Determines the constraints to use while measure the underlying text
   */
  LayoutConstraints getTextConstraints(const LayoutConstraints &layoutConstraints) const
  {
    if (BaseShadowNode::getConcreteProps().multiline) {
      return layoutConstraints;
    } else {
      // A single line TextInput acts as a horizontal scroller of infinitely
      // expandable text, so we want to measure the text as if it is allowed to
      // infinitely expand horizontally, and later clamp to the constraints of
      // the input.
      return LayoutConstraints{
          .minimumSize = layoutConstraints.minimumSize,
          .maximumSize =
              Size{
                  .width = std::numeric_limits<Float>::infinity(),
                  .height = layoutConstraints.maximumSize.height,
              },
          .layoutDirection = layoutConstraints.layoutDirection,
      };
    }
  }

  std::shared_ptr<const TextLayoutManager> textLayoutManager_;

 private:
  bool shouldNewRevisionDirtyMeasurement(const ShadowNode &sourceShadowNode, const ShadowNodeFragment &fragment)
      const override
  {
    // Whoever replaced the measure function may measure more than this node
    // knows about, so then every revision is measured.
    return fragment.props != nullptr || BaseShadowNode::getState() != sourceShadowNode.getState() ||
        !BaseShadowNode::hasOwnMeasureFunc();
  }

  /*
   * Creates a `State` object if needed.
   */
  void updateStateIfNeeded(const LayoutContext &layoutContext)
  {
    Sealable::ensureUnsealed();
    const auto &reactTreeAttributedString = getAttributedString(layoutContext);

    if (!needsStateUpdate(reactTreeAttributedString)) {
      return;
    }

    const auto &props = BaseShadowNode::getConcreteProps();
    BaseShadowNode::setStateData(
        TextInputState{
            AttributedStringBox{reactTreeAttributedString},
            reactTreeAttributedString,
            props.paragraphAttributes,
            props.mostRecentEventCount});
  }

  /*
   * Whether `layout()` replaces the text of the state with the given one.
   */
  bool needsStateUpdate(const AttributedString &reactTreeAttributedString) const
  {
    const auto &stateData = BaseShadowNode::getStateData();
    return !stateData.reactTreeAttributedString.isContentEqual(reactTreeAttributedString) ||
        stateData.reactTreeAttributedString.getBaseTextAttributes() !=
        reactTreeAttributedString.getBaseTextAttributes();
  }

  /*
   * Returns a `AttributedString` which represents text content of the node.
   */
  AttributedString getAttributedString(const LayoutContext &layoutContext) const
  {
    const auto &props = BaseShadowNode::getConcreteProps();
    const auto textAttributes = props.getEffectiveTextAttributes(layoutContext.fontSizeMultiplier);

    AttributedString attributedString;
    attributedString.appendFragment(
        AttributedString::Fragment{
            .string = props.text,
            .textAttributes = textAttributes,
            .parentShadowView = shadowViewFromShadowNode(*this)});

    auto attachments = BaseTextShadowNode::Attachments{};
    BaseTextShadowNode::buildAttributedString(textAttributes, *this, attributedString, attachments);
    attributedString.setBaseTextAttributes(textAttributes);
    return attributedString;
  }

  /*
   * Returns an `AttributedStringBox` which represents text content that should
   * be used for measuring purposes. It might contain actual text value,
   * placeholder value or some character that represents the size of the font.
   */
  AttributedStringBox attributedStringBoxToMeasure(const LayoutContext &layoutContext) const
  {
    // `layout()` replaces the text of the state after the measurement, so the
    // new text has to be measured here already. If the user has edited the text
    // since React rendered it, the native view ignores the new text and keeps
    // the one in the state. Whoever replaced the measure function, as
    // react-native-live-markdown does, may have written the text to measure to
    // the state.
    auto attributedString = getAttributedString(layoutContext);
    bool meaningfulState = BaseShadowNode::getState() &&
        BaseShadowNode::getState()->getRevision() != State::initialRevisionValue &&
        BaseShadowNode::getStateData().reactTreeAttributedString.getBaseTextAttributes().fontSizeMultiplier ==
            layoutContext.fontSizeMultiplier &&
        (!BaseShadowNode::hasOwnMeasureFunc() || !needsStateUpdate(attributedString) ||
         BaseShadowNode::getConcreteProps().mostRecentEventCount < BaseShadowNode::getStateData().mostRecentEventCount);
    if (meaningfulState) {
      const auto &stateData = BaseShadowNode::getStateData();
      auto attributedStringBox = stateData.attributedStringBox;
      if (attributedStringBox.getMode() == AttributedStringBox::Mode::OpaquePointer ||
          !attributedStringBox.getValue().isEmpty()) {
        return stateData.attributedStringBox;
      }
    }

    if (meaningfulState || attributedString.isEmpty()) {
      attributedString = getPlaceholderAttributedString(layoutContext);
    }
    return AttributedStringBox{attributedString};
  }

  AttributedString getPlaceholderAttributedString(const LayoutContext &layoutContext) const
  {
    const auto &props = BaseShadowNode::getConcreteProps();

    AttributedString attributedString;
    attributedString.setBaseTextAttributes(props.getEffectiveTextAttributes(layoutContext.fontSizeMultiplier));

    if (!props.placeholder.empty()) {
      attributedString.appendFragment(
          {.string = props.placeholder,
           .textAttributes = attributedString.getBaseTextAttributes(),
           .parentShadowView = {}});
    }
    return attributedString;
  }
};

} // namespace facebook::react
