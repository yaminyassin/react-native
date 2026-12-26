/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <functional>
#include <memory>
#include <string>

#include <gtest/gtest.h>

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/components/root/RootComponentDescriptor.h>
#include <react/renderer/components/textinput/BaseTextInputProps.h>
#include <react/renderer/components/textinput/BaseTextInputShadowNode.h>
#include <react/renderer/components/textinput/TextInputEventEmitter.h>
#include <react/renderer/components/textinput/TextInputState.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/components/view/ViewComponentDescriptor.h>
#include <react/renderer/components/view/conversions.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/core/PropsParserContext.h>
#include <react/renderer/element/ComponentBuilder.h>
#include <react/renderer/element/Element.h>

namespace facebook::react {

namespace {

/*
 * Puts every character on a line of its own, 10 points high at a font scale of
 * 1, so the height of a text input tells which text was measured.
 */
class OneCharacterPerLineTextLayoutManager final : public TextLayoutManager {
 public:
  using TextLayoutManager::TextLayoutManager;

  TextMeasurement measure(
      const AttributedStringBox& attributedStringBox,
      const ParagraphAttributes& /*paragraphAttributes*/,
      const TextLayoutContext& /*layoutContext*/,
      const LayoutConstraints& /*layoutConstraints*/) const override {
    measureCount++;
    Float height = 0;
    for (const auto& fragment : attributedStringBox.getValue().getFragments()) {
      height += static_cast<Float>(fragment.string.size()) * 10 *
          fragment.textAttributes.fontSizeMultiplier;
    }
    return {.size = {.width = 10, .height = height}, .attachments = {}};
  }

  mutable int measureCount{0};
};

// NOLINTNEXTLINE(modernize-avoid-c-arrays)
const char TestTextInputComponentName[] = "TestTextInput";

class TestTextInputShadowNode final : public BaseTextInputShadowNode<
                                          TestTextInputComponentName,
                                          BaseTextInputProps,
                                          TextInputEventEmitter,
                                          TextInputState> {
 public:
  using BaseTextInputShadowNode::BaseTextInputShadowNode;
  using BaseTextInputShadowNode::yogaNode_;
};

class TestTextInputComponentDescriptor final
    : public ConcreteComponentDescriptor<TestTextInputShadowNode> {
 public:
  using ConcreteComponentDescriptor::ConcreteComponentDescriptor;

 protected:
  void adopt(ShadowNode& shadowNode) const override {
    ConcreteComponentDescriptor::adopt(shadowNode);
    static_cast<TestTextInputShadowNode&>(shadowNode)
        .setTextLayoutManager(
            contextContainer_->at<std::shared_ptr<TextLayoutManager>>(
                "TextLayoutManager"));
  }
};

// NOLINTNEXTLINE(modernize-avoid-c-arrays)
const char FormattingParentComponentName[] = "FormattingParent";

/*
 * Measures its text input the way react-native-live-markdown does on iOS. It
 * replaces the measure function, writes formatted text to the state and
 * measures that: a text that starts with "#" is twice as high.
 */
class FormattingParentShadowNode final
    : public ConcreteViewShadowNode<FormattingParentComponentName> {
 public:
  FormattingParentShadowNode(
      const ShadowNodeFragment& fragment,
      const ShadowNodeFamily::Shared& family,
      ShadowNodeTraits traits)
      : ConcreteViewShadowNode(fragment, family, traits) {
    const auto& input =
        static_cast<const TestTextInputShadowNode&>(*getChildren().at(0));
    YGNodeSetMeasureFunc(&input.yogaNode_, measureInput);
  }

  FormattingParentShadowNode(
      const ShadowNode& sourceShadowNode,
      const ShadowNodeFragment& fragment)
      : ConcreteViewShadowNode(sourceShadowNode, fragment) {
    // The state is written during the measurement, so the text input must not
    // be shared with the previous revision.
    replaceChild(*getChildren().at(0), getChildren().at(0)->clone({}));
  }

 private:
  static YGSize measureInput(
      YGNodeConstRef yogaNode,
      float /*width*/,
      YGMeasureMode /*widthMode*/,
      float /*height*/,
      YGMeasureMode /*heightMode*/) {
    auto& input = static_cast<TestTextInputShadowNode&>(
        *static_cast<YogaLayoutableShadowNode*>(YGNodeGetContext(yogaNode)));

    auto data = input.getStateData();
    auto text = data.attributedStringBox.getValue().getString();
    auto textAttributes = TextAttributes{};
    textAttributes.fontSizeMultiplier = text.starts_with('#') ? 2 : 1;
    auto formattedText = AttributedString{};
    formattedText.appendFragment(
        {.string = text, .textAttributes = textAttributes});
    data.attributedStringBox = AttributedStringBox{formattedText};
    input.setStateData(std::move(data));

    auto size =
        static_cast<const LayoutableShadowNode&>(input).measureContent({}, {});
    return {
        .width = yogaFloatFromFloat(size.width),
        .height = yogaFloatFromFloat(size.height)};
  }
};

} // namespace

/*
 * Commits revisions of a text input with the text "abc" and a view below it.
 */
class BaseTextInputShadowNodeTest : public ::testing::Test {
 protected:
  explicit BaseTextInputShadowNodeTest(bool hasFormattingParent = false) {
    auto contextContainer = std::make_shared<ContextContainer>();
    contextContainer->insert(
        "TextLayoutManager",
        std::static_pointer_cast<TextLayoutManager>(textLayoutManager_));

    ComponentDescriptorProviderRegistry providerRegistry{};
    componentDescriptorRegistry_ =
        providerRegistry.createComponentDescriptorRegistry(
            ComponentDescriptorParameters{
                .eventDispatcher = EventDispatcher::Shared{},
                .contextContainer = contextContainer,
                .flavor = nullptr});
    providerRegistry.add(
        concreteComponentDescriptorProvider<RootComponentDescriptor>());
    providerRegistry.add(
        concreteComponentDescriptorProvider<ViewComponentDescriptor>());
    providerRegistry.add(
        concreteComponentDescriptorProvider<
            TestTextInputComponentDescriptor>());
    providerRegistry.add(
        concreteComponentDescriptorProvider<
            ConcreteComponentDescriptor<FormattingParentShadowNode>>());

    auto inputProps = std::make_shared<BaseTextInputProps>();
    inputProps->text = "abc";
    auto parentProps = std::make_shared<ViewProps>();
    parentProps->yogaStyle.setDisplay(yoga::Display::Contents);

    // clang-format off
    auto input =
        Element<TestTextInputShadowNode>()
          .reference(inputShadowNode_)
          .tag(2)
          .props([&] { return inputProps; });
    auto formattingParent =
        Element<FormattingParentShadowNode>()
          .tag(4)
          .props([&] { return parentProps; })
          .children({input});
    auto element =
        Element<RootShadowNode>()
          .reference(rootShadowNode_)
          .tag(1)
          .children({
            hasFormattingParent ? ElementFragment(formattingParent) : input,
            Element<ViewShadowNode>()
              .reference(siblingShadowNode_)
              .tag(3)
          });
    // clang-format on

    ComponentBuilder{componentDescriptorRegistry_}.build(element);
    layOutAndSeal();
  }

  void commit(
      const ShadowNode& target,
      const std::function<std::shared_ptr<ShadowNode>(const ShadowNode&)>&
          clone) {
    rootShadowNode_ = std::static_pointer_cast<RootShadowNode>(
        rootShadowNode_->cloneTree(target.getFamily(), clone));
    layOutAndSeal();
  }

  // Clones the text input as well, without anything new for it.
  void commitSibling() {
    siblingHeight_++;
    commit(*siblingShadowNode_, [&](const ShadowNode& oldShadowNode) {
      auto props = std::make_shared<ViewProps>();
      props->yogaStyle.setDimension(
          yoga::Dimension::Height,
          yoga::StyleSizeLength::points(siblingHeight_));
      return oldShadowNode.clone({.props = props});
    });
  }

  void commitProps(const std::function<void(BaseTextInputProps&)>& change) {
    commit(*inputShadowNode_, [&](const ShadowNode& oldShadowNode) {
      auto props = std::make_shared<BaseTextInputProps>(
          static_cast<const TestTextInputShadowNode&>(oldShadowNode)
              .getConcreteProps());
      change(*props);
      return oldShadowNode.clone({.props = props});
    });
  }

  // What the native view does when the user edits the text.
  void commitEdit(const std::string& text) {
    commit(*inputShadowNode_, [&](const ShadowNode& oldShadowNode) {
      auto data = static_cast<const TestTextInputShadowNode&>(oldShadowNode)
                      .getStateData();
      auto attributedString = AttributedString{};
      attributedString.appendFragment(
          {.string = text,
           .textAttributes =
               data.reactTreeAttributedString.getBaseTextAttributes()});
      data.attributedStringBox = AttributedStringBox{attributedString};
      data.mostRecentEventCount++;
      return oldShadowNode.clone(
          {.state = std::make_shared<TestTextInputShadowNode::ConcreteState>(
               std::make_shared<const TextInputState>(std::move(data)),
               *oldShadowNode.getState())});
    });
  }

  void commitFontScale(Float fontSizeMultiplier) {
    auto layoutContext = rootShadowNode_->getConcreteProps().layoutContext;
    layoutContext.fontSizeMultiplier = fontSizeMultiplier;
    rootShadowNode_ = rootShadowNode_->clone(
        PropsParserContext{-1, ContextContainer{}},
        rootShadowNode_->getConcreteProps().layoutConstraints,
        layoutContext);
    layOutAndSeal();
  }

  Float inputHeight() const {
    return LayoutableShadowNode::computeRelativeLayoutMetrics(
               inputShadowNode_->getFamily(), *rootShadowNode_, {})
        .frame.size.height;
  }

  std::shared_ptr<OneCharacterPerLineTextLayoutManager> textLayoutManager_ =
      std::make_shared<OneCharacterPerLineTextLayoutManager>(nullptr);

 private:
  void layOutAndSeal() {
    rootShadowNode_->layoutIfNeeded();
    rootShadowNode_->sealRecursive();
  }

  std::shared_ptr<const ComponentDescriptorRegistry>
      componentDescriptorRegistry_;
  std::shared_ptr<RootShadowNode> rootShadowNode_;
  std::shared_ptr<TestTextInputShadowNode> inputShadowNode_;
  std::shared_ptr<ViewShadowNode> siblingShadowNode_;
  float siblingHeight_{0};
};

TEST_F(BaseTextInputShadowNodeTest, keepsItsMeasurementWhenASiblingChanges) {
  commitEdit("abcde");
  commitSibling();
  auto measureCount = textLayoutManager_->measureCount;

  commitSibling();

  EXPECT_EQ(textLayoutManager_->measureCount, measureCount);
  EXPECT_EQ(inputHeight(), 50);
}

TEST_F(BaseTextInputShadowNodeTest, isMeasuredAgainWhenTheUserEditsTheText) {
  commitEdit("abcde");
  EXPECT_EQ(inputHeight(), 50);

  commitSibling();
  commitEdit("a");
  EXPECT_EQ(inputHeight(), 10);
}

TEST_F(BaseTextInputShadowNodeTest, isMeasuredAgainWhenItsPropsChange) {
  commitProps([](auto& props) { props.text = ""; });
  commitSibling();
  commitSibling();
  EXPECT_EQ(inputHeight(), 0);

  commitProps([](auto& props) { props.placeholder = "abcdef"; });
  EXPECT_EQ(inputHeight(), 60);
}

// `layout()` writes the text of the new props to the state after the text
// input was measured.
TEST_F(BaseTextInputShadowNodeTest, hasTheSizeOfTheTextThatReactRendered) {
  commitEdit("abcde");

  commitProps([](auto& props) {
    props.text = "ab";
    props.mostRecentEventCount = 1;
  });
  EXPECT_EQ(inputHeight(), 20);

  commitSibling();
  EXPECT_EQ(inputHeight(), 20);
}

TEST_F(BaseTextInputShadowNodeTest, keepsTheSizeOfAnEditThatReactDoesNotKnow) {
  commitEdit("abcd");
  commitEdit("abcde");

  // The native view ignores this text.
  commitProps([](auto& props) {
    props.text = "ab";
    props.mostRecentEventCount = 1;
  });
  EXPECT_EQ(inputHeight(), 50);

  commitSibling();
  EXPECT_EQ(inputHeight(), 50);

  commitProps([](auto& props) {
    props.text = "abcdef";
    props.mostRecentEventCount = 2;
  });
  EXPECT_EQ(inputHeight(), 60);
}

TEST_F(BaseTextInputShadowNodeTest, isMeasuredAgainWhenTheFontScaleChanges) {
  commitSibling();
  commitSibling();
  ASSERT_EQ(inputHeight(), 30);

  commitFontScale(2);
  EXPECT_EQ(inputHeight(), 60);
}

class FormattedTextInputTest : public BaseTextInputShadowNodeTest {
 protected:
  FormattedTextInputTest()
      : BaseTextInputShadowNodeTest(/*hasFormattingParent*/ true) {}
};

// The parent relies on two things: every revision of the text input is
// measured, and with the text that the parent has written to the state.
TEST_F(FormattedTextInputTest, isMeasuredWithTheTextOfItsParent) {
  commitProps([](auto& props) { props.text = "#abc"; });
  commitSibling();
  EXPECT_EQ(inputHeight(), 80);

  commitEdit("#abcd");
  EXPECT_EQ(inputHeight(), 100);

  commitProps([](auto& props) {
    props.text = "#abcd";
    props.mostRecentEventCount = 1;
  });
  EXPECT_EQ(inputHeight(), 100);

  commitSibling();
  EXPECT_EQ(inputHeight(), 100);
}

} // namespace facebook::react
