/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <UIKit/UIKit.h>
#import <XCTest/XCTest.h>

#import <React/NSTextStorage+FontScaling.h>
#import <react/featureflags/ReactNativeFeatureFlags.h>
#import <react/featureflags/ReactNativeFeatureFlagsDefaults.h>
#import <react/renderer/textlayoutmanager/RCTAttributedTextUtils.h>
#import <react/renderer/textlayoutmanager/RCTTextLayoutManager.h>

#include <react/renderer/attributedstring/AttributedString.h>
#include <react/renderer/attributedstring/ParagraphAttributes.h>

#include <chrono>
#include <future>
#include <limits>
#include <memory>
#include <string>
#include <utility>
#include <vector>

using facebook::react::AttributedString;
using facebook::react::colorFromRGBA;
using facebook::react::EllipsizeMode;
using facebook::react::Float;
using facebook::react::LayoutConstraints;
using facebook::react::LinesMeasurements;
using facebook::react::ParagraphAttributes;
using facebook::react::ReactNativeFeatureFlags;
using facebook::react::ReactNativeFeatureFlagsDefaults;
using facebook::react::TextDecorationLineType;
using facebook::react::TextLayoutContext;
using facebook::react::TextMeasurement;

class TextStorageWithNotificationsFeatureFlags : public ReactNativeFeatureFlagsDefaults {
 public:
  bool enableIOSTextStorageWithoutNotifications() override
  {
    return false;
  }
};

@interface RCTTextLayoutManagerTests : XCTestCase

@end

@implementation RCTTextLayoutManagerTests

- (void)setUp
{
  [super setUp];
  ReactNativeFeatureFlags::dangerouslyReset();
}

- (void)tearDown
{
  ReactNativeFeatureFlags::dangerouslyReset();
  [super tearDown];
}

struct NamedText {
  const char *name;
  AttributedString attributedString;
};

struct NamedParagraphAttributes {
  const char *name;
  ParagraphAttributes paragraphAttributes;
};

static AttributedString::Fragment
Fragment(std::string string, Float fontSize, std::string fontFamily = "", Float lineHeight = 0)
{
  AttributedString::Fragment fragment;
  fragment.string = std::move(string);
  fragment.textAttributes.fontSize = fontSize;
  fragment.textAttributes.fontFamily = std::move(fontFamily);
  if (lineHeight > 0) {
    fragment.textAttributes.lineHeight = lineHeight;
  }
  return fragment;
}

static AttributedString Text(std::vector<AttributedString::Fragment> fragments)
{
  AttributedString attributedString;
  for (auto &fragment : fragments) {
    attributedString.appendFragment(std::move(fragment));
  }
  return attributedString;
}

static std::vector<NamedText> Texts()
{
  return {
      {"one word", Text({Fragment("Hello", 14)})},
      {"wrapping", Text({Fragment("The quick brown fox jumps over the lazy dog, and then it jumps back again.", 14)})},
      {"mixed sizes", Text({Fragment("Small text, ", 12), Fragment("large text, ", 24), Fragment("small again.", 12)})},
      {"emoji",
       Text({Fragment(
           "Emoji 😀👨‍👩‍👧‍👦🏳️‍🌈 between words, and 🎉🎉🎉 further along.", 14)})},
      {"CJK", Text({Fragment("日本語のテキストと中文文本、그리고 한국어 텍스트 next to Latin text.", 14)})},
      {"Arabic", Text({Fragment("مرحبا بالعالم، هذا نص عربي ", 14), Fragment("followed by English.", 16)})},
      {"Thai and Devanagari", Text({Fragment("Thai ภาษาไทย, Devanagari हिन्दी, and symbols ∑∫√ ☃.", 14)})},
      {"newlines", Text({Fragment("First line\nSecond line\n\nFourth line, after an empty one\n", 14)})},
      {"line height", Text({Fragment("Text with a line height, 日本語 and 😀, that wraps around.", 14, "", 26)})},
      {"font family", Text({Fragment("Georgia with 日本語 and 😀 in it, long enough to wrap.", 15, "Georgia")})},
  };
}

static std::vector<NamedParagraphAttributes> ParagraphSettings()
{
  ParagraphAttributes twoLines;
  twoLines.maximumNumberOfLines = 2;
  twoLines.ellipsizeMode = EllipsizeMode::Tail;
  ParagraphAttributes shrinkToOneLine;
  shrinkToOneLine.maximumNumberOfLines = 1;
  shrinkToOneLine.ellipsizeMode = EllipsizeMode::Tail;
  shrinkToOneLine.adjustsFontSizeToFit = true;
  return {{"no line limit", ParagraphAttributes{}}, {"two lines", twoLines}, {"shrink to one line", shrinkToOneLine}};
}

static std::string Repeat(const std::string &string, int count)
{
  std::string repeated;
  for (int i = 0; i < count; i++) {
    repeated += string;
  }
  return repeated;
}

/*
 * Texts with many more lines than LineLimits() allows. The end of some of them changes the lines that are visible: a
 * taller font or line height moves them, and an underline is drawn over the ellipsis.
 *
 * TextKit also handles some short texts in another way. It breaks a line before ".5" only if the text has at most 512
 * characters. It leaves out the ellipsis if the visible lines have as many glyphs as the text has characters. And if a
 * line has no space for the ellipsis, its background reaches further when many glyphs are hidden.
 */
static std::vector<NamedText> LongTexts()
{
  const std::string words = Repeat("The quick brown fox jumps over the lazy dog. ", 30);
  AttributedString::Fragment underlined = Fragment(words, 14);
  underlined.textAttributes.textDecorationLineType = TextDecorationLineType::Underline;
  AttributedString::Fragment huge = Fragment(Repeat("WAVE ", 8), 150);
  AttributedString::Fragment large = Fragment(Repeat("WAVE ", 72), 120);
  huge.textAttributes.backgroundColor = large.textAttributes.backgroundColor = colorFromRGBA(255, 255, 0, 255);
  return {
      {"one paragraph", Text({Fragment(words, 14)})},
      {"a shorter paragraph", Text({Fragment(Repeat("The quick brown fox jumps over the lazy dog. ", 10), 14)})},
      {"paragraphs",
       Text({Fragment(Repeat("One line.\nA paragraph that wraps around in each of these tests.\n\n", 20), 14)})},
      {"one word", Text({Fragment(Repeat("a", 1400), 14)})},
      {"spaces before decimal points", Text({Fragment(Repeat("The odds are .5, .25 or .125 today. ", 30), 14)})},
      {"more glyphs than characters", Text({Fragment(Repeat("ĳĳĳ ", 126), 14)})},
      {"line height", Text({Fragment(words, 14, "", 26)})},
      {"font family", Text({Fragment(words, 15, "Georgia")})},
      {"title", Text({Fragment("A title\n", 24, "", 32), Fragment(words, 14, "", 20)})},
      {"larger font at the end", Text({Fragment(words, 14), Fragment("large", 24)})},
      {"larger line height at the end", Text({Fragment(words, 14, "", 20), Fragment("tall", 14, "", 40)})},
      {"underline at the end", Text({Fragment(words, 14), underlined})},
      {"no space for the ellipsis", Text({huge, large})},
      {"emoji at the start", Text({Fragment("😀👨‍👩‍👧‍👦🏳️‍🌈 " + words, 14)})},
      {"emoji at the end", Text({Fragment(words + "😀", 14)})},
      {"CJK at the end", Text({Fragment(words + "日本語", 14)})},
      {"Arabic at the end", Text({Fragment(words + "مرحبا بالعالم", 14)})},
      {"Arabic", Text({Fragment(Repeat("مرحبا بالعالم، هذا نص عربي. ", 50), 14)})},
  };
}

static ParagraphAttributes LineLimit(int maximumNumberOfLines, EllipsizeMode ellipsizeMode = EllipsizeMode::Tail)
{
  ParagraphAttributes paragraphAttributes;
  paragraphAttributes.maximumNumberOfLines = maximumNumberOfLines;
  paragraphAttributes.ellipsizeMode = ellipsizeMode;
  return paragraphAttributes;
}

static std::vector<NamedParagraphAttributes> LineLimits()
{
  return {
      {"one line", LineLimit(1)},
      {"three lines", LineLimit(3)},
      {"eight lines", LineLimit(8)},
      {"two lines, head", LineLimit(2, EllipsizeMode::Head)},
      {"two lines, middle", LineLimit(2, EllipsizeMode::Middle)},
      {"two lines, clip", LineLimit(2, EllipsizeMode::Clip)},
  };
}

static CGFloat MaximumFontSize(NSAttributedString *attributedString)
{
  __block CGFloat maximumFontSize = 0.0;
  [attributedString enumerateAttribute:NSFontAttributeName
                               inRange:NSMakeRange(0, attributedString.length)
                               options:0
                            usingBlock:^(UIFont *font, __unused NSRange range, __unused BOOL *stop) {
                              maximumFontSize = MAX(font.pointSize, maximumFontSize);
                            }];
  return maximumFontSize;
}

static NSLineBreakMode LineBreakMode(const ParagraphAttributes &paragraphAttributes)
{
  if (paragraphAttributes.maximumNumberOfLines == 0) {
    return NSLineBreakByClipping;
  }
  switch (paragraphAttributes.ellipsizeMode) {
    case EllipsizeMode::Clip:
      return NSLineBreakByClipping;
    case EllipsizeMode::Head:
      return NSLineBreakByTruncatingHead;
    case EllipsizeMode::Tail:
      return NSLineBreakByTruncatingTail;
    case EllipsizeMode::Middle:
      return NSLineBreakByTruncatingMiddle;
  }
}

/*
 * A plain NSTextStorage with a layout manager, set up the way RCTTextLayoutManager sets up its text storage.
 */
static NSTextStorage *ReferenceTextStorage(
    const AttributedString &attributedString,
    const ParagraphAttributes &paragraphAttributes,
    CGSize size)
{
  NSTextContainer *textContainer = [[NSTextContainer alloc] initWithSize:size];
  textContainer.lineFragmentPadding = 0.0;
  textContainer.lineBreakMode = LineBreakMode(paragraphAttributes);
  textContainer.maximumNumberOfLines = paragraphAttributes.maximumNumberOfLines;

  NSLayoutManager *layoutManager = [NSLayoutManager new];
  layoutManager.usesFontLeading = NO;
  [layoutManager addTextContainer:textContainer];

  NSTextStorage *textStorage =
      [[NSTextStorage alloc] initWithAttributedString:RCTNSAttributedStringFromAttributedString(attributedString)];
  RCTApplyBaselineOffset(textStorage);
  [textStorage addLayoutManager:layoutManager];

  if (paragraphAttributes.adjustsFontSizeToFit) {
    [textStorage scaleFontSizeToFitSize:size minimumFontSize:4.0 maximumFontSize:MaximumFontSize(textStorage)];
  }
  return textStorage;
}

/*
 * The text, the used rectangle and the baseline of every line that the layout manager of `textStorage` made.
 */
static NSArray<NSArray *> *Lines(NSTextStorage *textStorage)
{
  NSLayoutManager *layoutManager = textStorage.layoutManagers.firstObject;
  NSTextContainer *textContainer = layoutManager.textContainers.firstObject;
  NSMutableArray<NSArray *> *lines = [NSMutableArray new];
  [layoutManager enumerateLineFragmentsForGlyphRange:[layoutManager glyphRangeForTextContainer:textContainer]
                                          usingBlock:^(
                                              __unused CGRect rect,
                                              CGRect usedRect,
                                              __unused NSTextContainer *usedTextContainer,
                                              NSRange glyphRange,
                                              __unused BOOL *stop) {
                                            NSRange range = [layoutManager characterRangeForGlyphRange:glyphRange
                                                                                      actualGlyphRange:nil];
                                            CGFloat baseline = [layoutManager locationForGlyphAtIndex:range.location].y;
                                            [lines addObject:@[
                                              [textStorage.string substringWithRange:range],
                                              [NSValue valueWithCGRect:usedRect],
                                              @(baseline)
                                            ]];
                                          }];
  return lines;
}

- (void)testLinesMatchAPlainTextStorage
{
  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];

  NSUInteger comparedLines = 0;
  NSUInteger shrunkTexts = 0;
  for (const auto &text : Texts()) {
    for (const auto &setting : ParagraphSettings()) {
      for (CGFloat width : {60.0, 150.0, 320.0}) {
        NSString *where = [NSString stringWithFormat:@"%s, %s, width %.0f", text.name, setting.name, width];
        CGSize size = CGSizeMake(width, CGFLOAT_MAX);
        LinesMeasurements lines = [textLayoutManager getLinesForAttributedString:text.attributedString
                                                             paragraphAttributes:setting.paragraphAttributes
                                                                            size:size];

        NSTextStorage *textStorage = ReferenceTextStorage(text.attributedString, setting.paragraphAttributes, size);
        NSArray<NSArray *> *referenceLines = Lines(textStorage);
        if (MaximumFontSize(textStorage) <
            MaximumFontSize(RCTNSAttributedStringFromAttributedString(text.attributedString))) {
          shrunkTexts++;
        }

        XCTAssertEqual(lines.size(), referenceLines.count, @"%@", where);
        for (NSUInteger i = 0; i < MIN(lines.size(), referenceLines.count); i++) {
          const auto &frame = lines[i].frame;
          CGRect lineRect = CGRectMake(frame.origin.x, frame.origin.y, frame.size.width, frame.size.height);
          XCTAssertEqualObjects(@(lines[i].text.c_str()), referenceLines[i][0], @"%@, line %lu", where, i);
          XCTAssertTrue(CGRectEqualToRect(lineRect, [referenceLines[i][1] CGRectValue]), @"%@, line %lu", where, i);
          XCTAssertEqual(lines[i].ascender, [referenceLines[i][2] doubleValue], @"%@, line %lu", where, i);
          comparedLines++;
        }
      }
    }
  }
  XCTAssertGreaterThan(comparedLines, 200u);
  XCTAssertGreaterThan(shrunkTexts, 10u);
}

static NSData *Pixels(CGSize size, void (^draw)(void))
{
  UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat new];
  format.scale = 2;
  format.opaque = YES;
  UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:size format:format];
  UIImage *image = [renderer imageWithActions:^(__unused UIGraphicsImageRendererContext *context) {
    [UIColor.whiteColor setFill];
    UIRectFill(CGRectMake(0, 0, size.width, size.height));
    draw();
  }];
  return CFBridgingRelease(CGDataProviderCopyData(CGImageGetDataProvider(image.CGImage)));
}

static void Draw(NSTextStorage *textStorage, CGPoint origin)
{
  NSLayoutManager *layoutManager = textStorage.layoutManagers.firstObject;
  NSRange glyphRange = [layoutManager glyphRangeForTextContainer:layoutManager.textContainers.firstObject];
  [layoutManager drawBackgroundForGlyphRange:glyphRange atPoint:origin];
  [layoutManager drawGlyphsForGlyphRange:glyphRange atPoint:origin];
}

- (void)testDrawingMatchesAPlainTextStorage
{
  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];
  CGRect frame = CGRectMake(0, 0, 150, 160);
  NSData *blank = Pixels(
      frame.size,
      ^{
      });

  for (const auto &text : Texts()) {
    for (const auto &setting : ParagraphSettings()) {
      NSString *where = [NSString stringWithFormat:@"%s, %s", text.name, setting.name];
      NSData *drawn = Pixels(frame.size, ^{
        [textLayoutManager drawAttributedString:text.attributedString
                            paragraphAttributes:setting.paragraphAttributes
                                          frame:frame
                              drawHighlightPath:nil];
      });

      NSData *reference = Pixels(frame.size, ^{
        CGSize size =
            setting.paragraphAttributes.adjustsFontSizeToFit ? frame.size : CGSizeMake(frame.size.width, CGFLOAT_MAX);
        Draw(ReferenceTextStorage(text.attributedString, setting.paragraphAttributes, size), frame.origin);
      });

      XCTAssertNotEqualObjects(drawn, blank, @"%@", where);
      XCTAssertEqualObjects(drawn, reference, @"%@", where);
    }
  }
}

static TextMeasurement Measure(
    RCTTextLayoutManager *textLayoutManager,
    const AttributedString &attributedString,
    const ParagraphAttributes &paragraphAttributes,
    CGFloat width)
{
  TextLayoutContext layoutContext;
  layoutContext.pointScaleFactor = 100; // Sizes are rounded up to whole pixels.
  LayoutConstraints layoutConstraints;
  layoutConstraints.maximumSize = {
      .width = static_cast<Float>(width), .height = std::numeric_limits<Float>::infinity()};
  return [textLayoutManager measureAttributedString:attributedString
                                paragraphAttributes:paragraphAttributes
                                      layoutContext:layoutContext
                                  layoutConstraints:layoutConstraints];
}

static const CGFloat kMargin = 8;

static NSData *Drawing(
    RCTTextLayoutManager *textLayoutManager,
    const AttributedString &attributedString,
    const ParagraphAttributes &paragraphAttributes,
    CGSize size)
{
  // The margin shows what is drawn outside of the frame.
  return Pixels(CGSizeMake(size.width + 2 * kMargin, size.height + 2 * kMargin), ^{
    [textLayoutManager drawAttributedString:attributedString
                        paragraphAttributes:paragraphAttributes
                                      frame:{CGPointMake(kMargin, kMargin), size}
                          drawHighlightPath:nil];
  });
}

/*
 * A long text with a line limit is measured and drawn like a text storage that has the whole text.
 */
- (void)testLongTextsWithALineLimitMatchAPlainTextStorage
{
  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];

  const CGFloat width = 200;

  for (const auto &text : LongTexts()) {
    for (const auto &setting : LineLimits()) {
      NSString *where = [NSString stringWithFormat:@"%s, %s", text.name, setting.name];
      NSTextStorage *textStorage =
          ReferenceTextStorage(text.attributedString, setting.paragraphAttributes, CGSizeMake(width, CGFLOAT_MAX));
      // A text with a line that wraps is as wide as its container.
      CGSize size = CGSizeZero;
      NSUInteger length = 0;
      for (NSArray *line in Lines(textStorage)) {
        CGRect usedRect = [line[1] CGRectValue];
        length += [line[0] length];
        BOOL wraps = length < textStorage.length && ![line[0] hasSuffix:@"\n"];
        size.width = MAX(size.width, wraps ? width : CGRectGetWidth(usedRect));
        size.height = CGRectGetMaxY(usedRect);
      }

      TextMeasurement measurement =
          Measure(textLayoutManager, text.attributedString, setting.paragraphAttributes, width);
      XCTAssertEqualWithAccuracy(measurement.size.width, size.width, 0.02, @"%@", where);
      XCTAssertEqualWithAccuracy(measurement.size.height, size.height, 0.02, @"%@", where);

      size = CGSizeMake(width, ceil(size.height));
      NSData *drawn = Drawing(textLayoutManager, text.attributedString, setting.paragraphAttributes, size);
      NSData *reference = Pixels(CGSizeMake(size.width + 2 * kMargin, size.height + 2 * kMargin), ^{
        Draw(textStorage, CGPointMake(kMargin, kMargin));
      });
      XCTAssertEqualObjects(drawn, reference, @"%@", where);
    }
  }
}

/*
 * The ellipsis has the colors of the text before it, whatever the colors of the hidden text are.
 */
- (void)testEllipsisHasTheColorsOfTheTextBeforeIt
{
  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];
  const std::string words = Repeat("The quick brown fox jumps over the lazy dog. ", 20);
  AttributedString::Fragment blue = Fragment(words, 14);
  blue.textAttributes.foregroundColor = colorFromRGBA(0, 0, 255, 255);
  AttributedString::Fragment redOnYellow = Fragment(words, 14);
  redOnYellow.textAttributes.foregroundColor = colorFromRGBA(255, 0, 0, 255);
  redOnYellow.textAttributes.backgroundColor = colorFromRGBA(255, 255, 0, 255);

  CGSize size = CGSizeMake(200, 40);
  NSData *drawnBlue = Drawing(textLayoutManager, Text({blue}), LineLimit(2), size);
  NSData *drawnRedOnYellow = Drawing(textLayoutManager, Text({redOnYellow}), LineLimit(2), size);
  XCTAssertNotEqualObjects(drawnBlue, drawnRedOnYellow);
  XCTAssertEqualObjects(Drawing(textLayoutManager, Text({blue, redOnYellow}), LineLimit(2), size), drawnBlue);
  XCTAssertEqualObjects(Drawing(textLayoutManager, Text({redOnYellow, blue}), LineLimit(2), size), drawnRedOnYellow);
}

/*
 * A measurement has an attachment for every inline view, also for those in the hidden text.
 */
- (void)testInlineViewsInHiddenTextAreClipped
{
  AttributedString::Fragment words = Fragment(Repeat("The quick brown fox jumps over the lazy dog. ", 20), 14);
  AttributedString::Fragment inlineView = Fragment(AttributedString::Fragment::AttachmentCharacter(), 14);
  inlineView.parentShadowView.layoutMetrics.frame.size = {.width = 20, .height = 10};

  TextMeasurement measurement =
      Measure([RCTTextLayoutManager new], Text({inlineView, words, inlineView, words}), LineLimit(2), 200);

  XCTAssertEqual(measurement.attachments.size(), 2u);
  XCTAssertFalse(measurement.attachments.front().isClipped);
  XCTAssertTrue(measurement.attachments.back().isClipped);
}

/*
 * TextKit makes glyphs for all the text it gets, so most of the hidden text is left out. A text storage posts a
 * notification when it gets its text if the enableIOSTextStorageWithoutNotifications feature flag is off.
 */
- (void)testMostOfTheHiddenTextIsNotLaidOut
{
  XCTAssertTrue(NSThread.isMainThread);
  ReactNativeFeatureFlags::override(std::make_unique<TextStorageWithNotificationsFeatureFlags>());
  AttributedString::Fragment words = Fragment(Repeat("The quick brown fox jumps over the lazy dog. ", 250), 14, "", 20);
  std::vector<NamedText> texts = {
      {"one paragraph", Text({words})}, {"title", Text({Fragment("A title\n", 24, "", 32), words})}};

  __block NSUInteger longestText = 0;
  id<NSObject> observer =
      [NSNotificationCenter.defaultCenter addObserverForName:NSTextStorageDidProcessEditingNotification
                                                      object:nil
                                                       queue:nil
                                                  usingBlock:^(NSNotification *note) {
                                                    if (NSThread.isMainThread) {
                                                      longestText = MAX([note.object length], longestText);
                                                    }
                                                  }];
  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];
  for (const auto &text : texts) {
    longestText = 0;
    TextMeasurement measurement = Measure(textLayoutManager, text.attributedString, LineLimit(2), 200);
    NSUInteger longestMeasuredText = longestText;
    longestText = 0;
    Drawing(textLayoutManager, text.attributedString, LineLimit(2), CGSizeMake(200, ceil(measurement.size.height)));

    XCTAssertGreaterThan(longestMeasuredText, 0u, @"%s", text.name);
    XCTAssertLessThan(longestMeasuredText, 1000u, @"%s", text.name);
    XCTAssertEqual(longestText, longestMeasuredText, @"%s", text.name);
  }
  [NSNotificationCenter.defaultCenter removeObserver:observer];
}

/*
 * Measures a plain text, a text with a line height, and a text that is shrunk to fit one line. RCTTextLayoutManager
 * edits its text storage for the last two after it has created it.
 */
static void MeasureTexts(RCTTextLayoutManager *textLayoutManager)
{
  NSMutableParagraphStyle *lineHeight = [NSMutableParagraphStyle new];
  lineHeight.minimumLineHeight = 26;
  lineHeight.maximumLineHeight = 26;
  UIFont *font = [UIFont systemFontOfSize:14];
  NSString *string = @"Text that is measured, and is too long for one line of the width it is given.";
  NSAttributedString *plainText = [[NSAttributedString alloc] initWithString:string
                                                                  attributes:@{NSFontAttributeName : font}];
  NSAttributedString *lineHeightText = [[NSAttributedString alloc]
      initWithString:string
          attributes:@{NSFontAttributeName : font, NSParagraphStyleAttributeName : lineHeight}];
  ParagraphAttributes shrinkToOneLine;
  shrinkToOneLine.maximumNumberOfLines = 1;
  shrinkToOneLine.ellipsizeMode = EllipsizeMode::Tail;
  shrinkToOneLine.adjustsFontSizeToFit = true;
  LayoutConstraints layoutConstraints;
  layoutConstraints.maximumSize = {.width = 200, .height = std::numeric_limits<Float>::infinity()};

  [textLayoutManager measureNSAttributedString:plainText
      paragraphAttributes:ParagraphAttributes {}
      layoutContext:TextLayoutContext {}
      layoutConstraints:layoutConstraints];
  [textLayoutManager measureNSAttributedString:lineHeightText
      paragraphAttributes:ParagraphAttributes {}
      layoutContext:TextLayoutContext {}
      layoutConstraints:layoutConstraints];
  [textLayoutManager measureNSAttributedString:plainText
                           paragraphAttributes:shrinkToOneLine
                                 layoutContext:TextLayoutContext {}
                             layoutConstraints:layoutConstraints];
}

/*
 * Measures on this thread and returns the number of text storage notifications that this thread posted meanwhile.
 * Another thread can edit a text storage of its own at the same time, so only this thread's notifications are counted.
 */
static NSUInteger TextStorageNotificationCountWhileMeasuring()
{
  __block NSUInteger notificationCount = 0;
  NSMutableArray<id<NSObject>> *observers = [NSMutableArray new];
  for (NSNotificationName name in
       @[ NSTextStorageWillProcessEditingNotification, NSTextStorageDidProcessEditingNotification ]) {
    [observers addObject:[NSNotificationCenter.defaultCenter addObserverForName:name
                                                                         object:nil
                                                                          queue:nil
                                                                     usingBlock:^(__unused NSNotification *note) {
                                                                       if (NSThread.isMainThread) {
                                                                         notificationCount++;
                                                                       }
                                                                     }]];
  }

  MeasureTexts([RCTTextLayoutManager new]);

  for (id<NSObject> observer in observers) {
    [NSNotificationCenter.defaultCenter removeObserver:observer];
  }
  return notificationCount;
}

/*
 * NSTextStorage posts a notification to the default notification center before and after it processes an edit, which
 * makes an edit depend on every observer of them. With the enableIOSTextStorageWithoutNotifications feature flag on,
 * which is the default, RCTTextLayoutManager measures with a text storage that posts none.
 */
- (void)testMeasuringPostsNoTextStorageNotifications
{
  XCTAssertTrue(NSThread.isMainThread);
  XCTAssertEqual(TextStorageNotificationCountWhileMeasuring(), 0u);
}

/*
 * With the enableIOSTextStorageWithoutNotifications feature flag off, RCTTextLayoutManager measures with an
 * NSTextStorage, which posts the notifications.
 */
- (void)testMeasuringPostsTextStorageNotificationsWhenTheFeatureFlagIsOff
{
  XCTAssertTrue(NSThread.isMainThread);
  ReactNativeFeatureFlags::override(std::make_unique<TextStorageWithNotificationsFeatureFlags>());
  XCTAssertGreaterThan(TextStorageNotificationCountWhileMeasuring(), 0u);
}

/*
 * The thread that posts a notification waits for an observer that asked for delivery on the main queue, until the main
 * thread has run the observer. UIKit registers such an observer for the notifications of every text storage while a
 * search field is on screen. Text is measured on the JavaScript thread, and the main thread blocks on the JavaScript
 * thread when it flushes an event synchronously.
 *
 * This adds such an observer, measures on a background queue, and blocks the main thread for at most `wait` without
 * running its queue. It returns whether the measurements finished in that time, after it has run the main queue until
 * they finished.
 */
static BOOL MeasuresOffTheMainThreadWhileItIsBlocked(std::chrono::seconds wait)
{
  id<NSObject> observer =
      [NSNotificationCenter.defaultCenter addObserverForName:NSTextStorageDidProcessEditingNotification
                                                      object:nil
                                                       queue:NSOperationQueue.mainQueue
                                                  usingBlock:^(__unused NSNotification *note){
                                                  }];

  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];
  auto measured = std::make_shared<std::promise<void>>();
  std::future<void> isMeasured = measured->get_future();
  dispatch_queue_t measureQueue = dispatch_queue_create("RCTTextLayoutManagerTests.measure", DISPATCH_QUEUE_SERIAL);
  dispatch_async(measureQueue, ^{
    MeasureTexts(textLayoutManager);
    measured->set_value();
  });

  BOOL measuredWhileMainThreadWasBlocked = isMeasured.wait_for(wait) == std::future_status::ready;

  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:10];
  while (isMeasured.wait_for(std::chrono::seconds(0)) != std::future_status::ready &&
         deadline.timeIntervalSinceNow > 0) {
    [NSRunLoop.currentRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
  }
  [NSNotificationCenter.defaultCenter removeObserver:observer];
  return measuredWhileMainThreadWasBlocked;
}

- (void)testMeasuringOffTheMainThreadDoesNotWaitForTheMainQueue
{
  XCTAssertTrue(NSThread.isMainThread);
  XCTAssertTrue(MeasuresOffTheMainThreadWhileItIsBlocked(std::chrono::seconds(10)));
}

- (void)testMeasuringOffTheMainThreadWaitsForTheMainQueueWhenTheFeatureFlagIsOff
{
  XCTAssertTrue(NSThread.isMainThread);
  ReactNativeFeatureFlags::override(std::make_unique<TextStorageWithNotificationsFeatureFlags>());
  XCTAssertFalse(MeasuresOffTheMainThreadWhileItIsBlocked(std::chrono::seconds(1)));
}

static std::vector<std::pair<std::string, TextMeasurement>> Measurements()
{
  RCTTextLayoutManager *textLayoutManager = [RCTTextLayoutManager new];
  std::vector<std::pair<std::string, TextMeasurement>> measurements;
  for (const auto &text : Texts()) {
    for (const auto &setting : ParagraphSettings()) {
      for (Float width : {60.0, 150.0, 320.0}) {
        LayoutConstraints layoutConstraints;
        layoutConstraints.maximumSize = {.width = width, .height = std::numeric_limits<Float>::infinity()};
        std::string name =
            std::string(text.name) + ", " + setting.name + ", width " + std::to_string(static_cast<int>(width));
        measurements.emplace_back(
            name,
            [textLayoutManager measureAttributedString:text.attributedString
                                   paragraphAttributes:setting.paragraphAttributes
                                         layoutContext:TextLayoutContext {}
                                     layoutConstraints:layoutConstraints]);
      }
    }
  }
  return measurements;
}

/*
 * Every text measures to the same size with the enableIOSTextStorageWithoutNotifications feature flag on and off.
 */
- (void)testMeasurementsMatchWithTheFeatureFlagOnAndOff
{
  auto measurements = Measurements();

  ReactNativeFeatureFlags::dangerouslyReset();
  ReactNativeFeatureFlags::override(std::make_unique<TextStorageWithNotificationsFeatureFlags>());
  auto measurementsWithTheFlagOff = Measurements();

  XCTAssertEqual(measurements.size(), 90u);
  XCTAssertEqual(measurementsWithTheFlagOff.size(), measurements.size());
  for (size_t i = 0; i < MIN(measurements.size(), measurementsWithTheFlagOff.size()); i++) {
    const auto &[name, measurement] = measurements[i];
    const auto &measurementWithTheFlagOff = measurementsWithTheFlagOff[i].second;
    XCTAssertGreaterThan(measurement.size.height, 0, @"%s", name.c_str());
    XCTAssertEqual(measurement.size.width, measurementWithTheFlagOff.size.width, @"%s", name.c_str());
    XCTAssertEqual(measurement.size.height, measurementWithTheFlagOff.size.height, @"%s", name.c_str());
  }
}

@end
