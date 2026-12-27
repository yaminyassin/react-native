/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <React/RCTConversions.h>
#import <React/RCTPointerSampler.h>
#import <React/RCTSurfaceProtocol.h>
#import <React/RCTSurfaceView.h>
#import <React/RCTTouchableComponentViewProtocol.h>
#import <XCTest/XCTest.h>
#import <react/renderer/components/view/ViewComponentDescriptor.h>
#import <react/renderer/core/EventDispatcher.h>
#import <react/renderer/mounting/ShadowTree.h>
#import <react/renderer/pointerevents/PointerEventsBackend.h>
#import <react/renderer/runtimescheduler/RuntimeScheduler.h>
#import <react/renderer/uimanager/UIManager.h>
#import <react/utils/ContextContainer.h>

#import <functional>
#import <map>
#import <memory>
#import <string>
#import <utility>
#import <vector>

#if TARGET_OS_IOS

using namespace facebook::react;

namespace {

constexpr SurfaceId kSurface = 11;
constexpr Tag kBox = 2;
constexpr Tag kScroll = 4;
constexpr Tag kRow = 6;
constexpr Tag kFlattened = 10;
constexpr SurfaceId kOtherSurface = 21;
constexpr Tag kOther = 8;

const std::map<Tag, std::string> kNodeNames = {
    {kSurface, "root"},
    {kBox, "box"},
    {kScroll, "scroll"},
    {kRow, "row"},
    {kFlattened, "flattened"},
    {kOtherSurface, "other root"},
    {kOther, "other"},
};

/* The other events follow from these. */
const std::map<std::string, std::string> kEventNames = {
    {"topPointerOver", "over"},
    {"topPointerDown", "down"},
    {"topPointerMove", "move"},
    {"topPointerUp", "up"},
    {"topPointerCancel", "cancel"},
    {"topPointerOut", "out"},
};

struct TestNode {
  Tag tag;
  std::vector<TestNode> children;
};

/*
 * React Native, where JavaScript never runs. It has two surfaces, and records the pointer events that native code
 * hears.
 */
class TestRenderer final {
 public:
  TestRenderer()
  {
    StatePipe statePipe = [](const StateUpdate & /*update*/) {};
    auto owner = std::make_shared<EventBeat::OwnerBox>();
    eventDispatcher_ = std::make_shared<EventDispatcher>(
        EventQueueProcessor({}, {}, statePipe, {}),
        std::make_unique<EventBeat>(owner, runtimeScheduler_),
        statePipe,
        std::weak_ptr<EventLogger>{});
    owner->owner = eventDispatcher_;
    eventDispatcher_->addListener(std::make_shared<const EventListener>([this](const RawEvent &event) {
      record(event.type, static_cast<const W3CPointerEvent &>(*event.eventPayload));
      return false;
    }));
    uiManager->setPointerEventsBackend(
        std::make_shared<PointerEventsBackend>(uiManager, eventDispatcher_, std::weak_ptr<EventLogger>{}));

    startSurface(kSurface, {{.tag = kBox}, {.tag = kScroll, .children = {{.tag = kRow}}}, {.tag = kFlattened}});
    startSurface(kOtherSurface, {{.tag = kOther}});
  }

  ~TestRenderer()
  {
    for (auto surfaceId : {kSurface, kOtherSurface}) {
      uiManager->stopSurface(surfaceId)->commitEmptyTree();
    }
  }

  void setProps(Tag tag, const std::shared_ptr<ViewShadowNodeProps> &props)
  {
    uiManager->getShadowTreeRegistry().visit(kSurface, [&](const ShadowTree &shadowTree) {
      shadowTree.commit(
          [&](const RootShadowNode &root) {
            return std::static_pointer_cast<RootShadowNode>(root.cloneTree(
                *families.at(tag), [&](const ShadowNode &node) { return node.clone({.props = props}); }));
          },
          {});
    });
  }

  void setTouchAction(Tag tag, TouchAction touchAction)
  {
    auto props = std::make_shared<ViewShadowNodeProps>();
    props->touchAction = touchAction;
    setProps(tag, props);
  }

 private:
  void startSurface(SurfaceId surfaceId, const std::vector<TestNode> &nodes)
  {
    auto size = facebook::react::Size{.width = 300, .height = 300};
    auto shadowTree = std::make_unique<ShadowTree>(
        surfaceId,
        LayoutConstraints{.minimumSize = size, .maximumSize = size},
        LayoutContext{},
        *uiManager,
        *contextContainer_);
    shadowTree->commit(
        [&](const RootShadowNode &root) {
          return std::make_shared<RootShadowNode>(
              root, ShadowNodeFragment{.children = createShadowNodes(surfaceId, nodes)});
        },
        {});
    uiManager->startSurface(std::move(shadowTree), "test", folly::dynamic::object, DisplayMode::Visible);
  }

  std::shared_ptr<const std::vector<std::shared_ptr<const ShadowNode>>> createShadowNodes(
      SurfaceId surfaceId,
      const std::vector<TestNode> &nodes)
  {
    auto shadowNodes = std::make_shared<std::vector<std::shared_ptr<const ShadowNode>>>();
    for (const auto &node : nodes) {
      auto family =
          componentDescriptor_.createFamily({.tag = node.tag, .surfaceId = surfaceId, .instanceHandle = nullptr});
      families[node.tag] = family;
      shadowNodes->push_back(componentDescriptor_.createShadowNode(
          {.props = ViewShadowNode::defaultSharedProps(), .children = createShadowNodes(surfaceId, node.children)},
          family));
    }
    return shadowNodes;
  }

  void record(const std::string &type, const W3CPointerEvent &event)
  {
    auto name = kEventNames.find(type);
    if (name == kEventNames.end()) {
      return;
    }
    auto line = event.pointerType + " " + name->second + " " + kNodeNames.at(event.target->getTag());
    if (type == "topPointerDown" || type == "topPointerMove" || type == "topPointerUp") {
      line += " " + std::to_string(static_cast<int>(event.clientPoint.x)) + "," +
          std::to_string(static_cast<int>(event.clientPoint.y));
    }
    lines.push_back(line);
    lastEvent = event;
    if (auto currentListener = std::exchange(listener, nullptr)) {
      currentListener();
    }
  }

  std::shared_ptr<ContextContainer> contextContainer_{std::make_shared<ContextContainer>()};
  RuntimeScheduler runtimeScheduler_{[](std::function<void(facebook::jsi::Runtime &)> && /*callback*/) {}};
  ViewComponentDescriptor componentDescriptor_{
      ComponentDescriptorParameters{.eventDispatcher = {}, .contextContainer = contextContainer_, .flavor = nullptr}};
  std::shared_ptr<EventDispatcher> eventDispatcher_;

 public:
  std::shared_ptr<UIManager> uiManager{std::make_shared<UIManager>(
      [](std::function<void(facebook::jsi::Runtime &)> && /*callback*/) {},
      contextContainer_)};
  std::map<Tag, std::shared_ptr<const ShadowNodeFamily>> families;

  /* What was heard. */
  std::vector<std::string> lines;
  W3CPointerEvent lastEvent;

  /* Is called during the next event. */
  std::function<void()> listener;
};

/* The one that runs now. */
std::unique_ptr<TestRenderer> renderer;

} // namespace

@interface RCTPointerSampler (Testing)
- (void)handleHover:(UIHoverGestureRecognizer *)recognizer;
@end

/* Stands for a surface presenter with its scheduler. */
@interface RCTPointerTestSurfacePresenter : NSObject
/* Like when the surfaces are those of another instance of React Native. */
@property (nonatomic, assign) BOOL knowsNoSurface;
@end

@implementation RCTPointerTestSurfacePresenter

- (id)surfaceForRootTag:(ReactTag)rootTag
{
  return renderer == nullptr || _knowsNoSurface ? nil : self;
}

- (id)scheduler
{
  return self;
}

- (const std::shared_ptr<UIManager>)uiManager
{
  return renderer->uiManager;
}

@end

/* Stands for the other surface. */
@interface RCTPointerTestSurface : NSObject
@end

@implementation RCTPointerTestSurface

- (NSInteger)rootTag
{
  return kOtherSurface;
}

- (RCTSurfaceStage)stage
{
  return RCTSurfaceStageRunning;
}

@end

/* Counts how often the sampler looks up what is at a point. */
@interface RCTPointerTestWindow : UIWindow
@property (nonatomic, assign) NSInteger hitTestCount;
@end

@implementation RCTPointerTestWindow

- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event
{
  _hitTestCount++;
  return [super hitTest:point withEvent:event];
}

@end

/* Its tag is the one of its node. */
@interface RCTPointerTestView : UIView <RCTTouchableComponentViewProtocol>
@end

@implementation RCTPointerTestView

- (SharedTouchEventEmitter)touchEventEmitterAtPoint:(CGPoint)point
{
  auto family = renderer->families.find(static_cast<Tag>(self.tag));
  return family == renderer->families.end()
      ? nullptr
      : std::static_pointer_cast<const TouchEventEmitter>(family->second->getEventEmitter());
}

@end

/* It has begun. */
@interface RCTPointerTestLongPressGestureRecognizer : UILongPressGestureRecognizer
@end

@implementation RCTPointerTestLongPressGestureRecognizer

- (UIGestureRecognizerState)state
{
  return UIGestureRecognizerStateBegan;
}

@end

@interface RCTPointerTestPanGestureRecognizer : UIPanGestureRecognizer
@property (nonatomic, assign) UIGestureRecognizerState testState;
@property (nonatomic, assign) CGPoint testTranslation;
@end

@implementation RCTPointerTestPanGestureRecognizer

- (UIGestureRecognizerState)state
{
  return _testState;
}

- (CGPoint)translationInView:(UIView *)view
{
  auto start = [view convertPoint:CGPointZero fromView:nil];
  auto end = [view convertPoint:_testTranslation fromView:nil];
  return CGPointMake(end.x - start.x, end.y - start.y);
}

@end

@interface RCTPointerTestScrollView : UIScrollView
@property (nonatomic, readonly) RCTPointerTestPanGestureRecognizer *testPanGestureRecognizer;
@end

@implementation RCTPointerTestScrollView {
  RCTPointerTestPanGestureRecognizer *_testPanGestureRecognizer;
}

- (RCTPointerTestPanGestureRecognizer *)testPanGestureRecognizer
{
  if (_testPanGestureRecognizer == nil) {
    _testPanGestureRecognizer = [RCTPointerTestPanGestureRecognizer new];
  }
  return _testPanGestureRecognizer;
}

- (UIPanGestureRecognizer *)panGestureRecognizer
{
  return self.testPanGestureRecognizer;
}

@end

/* All positions are in the root view, which is at the origin of the window. */
@interface RCTPointerTestTouch : UITouch
@property (nonatomic, assign) UITouchType testType;
@property (nonatomic, assign) UITouchPhase testPhase;
@property (nonatomic, assign) CGPoint testLocation;
@property (nonatomic, assign) CGFloat testForce;
@property (nonatomic, assign) CGFloat testMaximumPossibleForce;
@property (nonatomic, assign) CGFloat testMajorRadius;
@property (nonatomic, assign) CGFloat testAltitudeAngle;
@property (nonatomic, assign) CGFloat testAzimuthAngle;
@property (nonatomic, assign) CGFloat testRollAngle;
@property (nonatomic, copy) NSArray<UIGestureRecognizer *> *testGestureRecognizers;
@end

@implementation RCTPointerTestTouch

+ (instancetype)touchOfType:(UITouchType)type at:(CGPoint)location
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch new];
  touch.testType = type;
  touch.testLocation = location;
  touch.testAltitudeAngle = M_PI_2;
  return touch;
}

- (UITouchType)type
{
  return _testType;
}

- (UITouchPhase)phase
{
  return _testPhase;
}

- (NSTimeInterval)timestamp
{
  return 1;
}

- (CGPoint)locationInView:(UIView *)view
{
  return _testLocation;
}

- (CGPoint)preciseLocationInView:(UIView *)view
{
  return _testLocation;
}

- (CGFloat)force
{
  return _testForce;
}

- (CGFloat)maximumPossibleForce
{
  return _testMaximumPossibleForce;
}

- (CGFloat)majorRadius
{
  return _testMajorRadius;
}

- (CGFloat)altitudeAngle
{
  return _testAltitudeAngle;
}

- (CGFloat)azimuthAngleInView:(UIView *)view
{
  return _testAzimuthAngle;
}

- (CGFloat)rollAngle
{
  return _testRollAngle;
}

- (NSArray<UIGestureRecognizer *> *)gestureRecognizers
{
  return _testGestureRecognizers;
}

@end

@interface RCTPointerTestEvent : UIEvent
@property (nonatomic, assign) UIEventButtonMask testButtonMask;
@property (nonatomic, assign) UIKeyModifierFlags testModifierFlags;
@property (nonatomic, copy) NSArray<UITouch *> *testCoalescedTouches;
@property (nonatomic, copy) NSArray<UITouch *> *testPredictedTouches;
@end

@implementation RCTPointerTestEvent

- (UIEventButtonMask)buttonMask
{
  return _testButtonMask;
}

- (UIKeyModifierFlags)modifierFlags
{
  return _testModifierFlags;
}

- (NSArray<UITouch *> *)coalescedTouchesForTouch:(UITouch *)touch
{
  return _testCoalescedTouches;
}

- (NSArray<UITouch *> *)predictedTouchesForTouch:(UITouch *)touch
{
  // UIKit knows them only for the touch itself.
  return [_testCoalescedTouches containsObject:touch] ? @[] : _testPredictedTouches;
}

@end

@interface RCTPointerTestHoverGestureRecognizer : UIHoverGestureRecognizer
@property (nonatomic, assign) UIGestureRecognizerState testState;
@property (nonatomic, assign) CGPoint testLocation;
@property (nonatomic, assign) CGFloat testAltitudeAngle;
@property (nonatomic, assign) CGFloat testAzimuthAngle;
@property (nonatomic, assign) CGFloat testRollAngle;
@property (nonatomic, assign) UIKeyModifierFlags testModifierFlags;
@end

@implementation RCTPointerTestHoverGestureRecognizer

+ (instancetype)recognizerOfType:(UITouchType)type at:(CGPoint)location
{
  RCTPointerTestHoverGestureRecognizer *recognizer = [RCTPointerTestHoverGestureRecognizer new];
  recognizer.allowedTouchTypes = @[ @(type) ];
  recognizer.testState = UIGestureRecognizerStateChanged;
  recognizer.testLocation = location;
  recognizer.testAltitudeAngle = M_PI_2;
  return recognizer;
}

- (UIGestureRecognizerState)state
{
  return _testState;
}

- (CGPoint)locationInView:(UIView *)view
{
  return _testLocation;
}

- (CGFloat)altitudeAngle
{
  return _testAltitudeAngle;
}

- (CGFloat)azimuthAngleInView:(UIView *)view
{
  return _testAzimuthAngle;
}

- (CGFloat)rollAngle
{
  return _testRollAngle;
}

- (UIKeyModifierFlags)modifierFlags
{
  return _testModifierFlags;
}

@end

@interface RCTPointerSamplerTests : XCTestCase
@end

@implementation RCTPointerSamplerTests {
  RCTPointerTestSurfacePresenter *_surfacePresenter;
  RCTPointerTestWindow *_window;
  UIView *_rootView;
  UIView *_box;
  RCTPointerTestScrollView *_scrollView;
  RCTPointerSampler *_sampler;
}

- (void)setUp
{
  [super setUp];
  renderer = std::make_unique<TestRenderer>();
  _surfacePresenter = [RCTPointerTestSurfacePresenter new];
  [RCTPointerSampler addSurfacePresenter:(RCTSurfacePresenter *)_surfacePresenter];

  _window = [[RCTPointerTestWindow alloc] initWithFrame:CGRectMake(0, 0, 300, 300)];
  _window.hidden = NO;
  _rootView = [[UIView alloc] initWithFrame:_window.bounds];
  [_window addSubview:_rootView];
  _box = [self _addViewWithTag:kBox frame:CGRectMake(0, 0, 100, 100) toView:_rootView];
  UIView *scroll = [self _addViewWithTag:kScroll frame:CGRectMake(100, 0, 100, 100) toView:_rootView];
  _scrollView = [[RCTPointerTestScrollView alloc] initWithFrame:scroll.bounds];
  _scrollView.contentSize = CGSizeMake(100, 1000);
  [scroll addSubview:_scrollView];
  [self _addViewWithTag:kRow frame:CGRectMake(0, 0, 100, 1000) toView:_scrollView];

  _sampler = [RCTPointerSampler new];
  [_sampler attachToView:_rootView];
}

- (void)tearDown
{
  [_sampler detachFromView:_rootView];
  // Take the window out of its scene, where UIKit would keep laying it out.
  _window.windowScene = nil;
  _window = nil;
  _surfacePresenter = nil;
  renderer = nullptr;
  [super tearDown];
}

- (UIView *)_addViewWithTag:(Tag)tag frame:(CGRect)frame toView:(UIView *)parent
{
  UIView *view = [[RCTPointerTestView alloc] initWithFrame:frame];
  view.tag = tag;
  [parent addSubview:view];
  return view;
}

/*
 * Adds another root view, like that of a modal.
 */
- (RCTPointerSampler *)_addRootViewForViewWithTag:(Tag)tag
{
  UIView *rootView = [[UIView alloc] initWithFrame:_window.bounds];
  [_window addSubview:rootView];
  [self _addViewWithTag:tag frame:CGRectMake(0, 0, 100, 100) toView:rootView];
  RCTPointerSampler *sampler = [RCTPointerSampler new];
  [sampler attachToView:rootView];
  return sampler;
}

- (void)_press:(RCTPointerTestTouch *)touch
{
  [_sampler touchesBegan:[NSSet setWithObject:touch] withEvent:[RCTPointerTestEvent new]];
}

- (void)_move:(RCTPointerTestTouch *)touch to:(CGPoint)location
{
  touch.testLocation = location;
  [_sampler touchesMoved:[NSSet setWithObject:touch] withEvent:[RCTPointerTestEvent new]];
}

- (void)_release:(RCTPointerTestTouch *)touch
{
  touch.testPhase = UITouchPhaseEnded;
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  // The phase says that nothing is pressed any more, whatever is here.
  event.testButtonMask = UIEventButtonMaskPrimary;
  [_sampler touchesEnded:[NSSet setWithObject:touch] withEvent:event];
}

- (void)_hoverWithType:(UITouchType)type at:(CGPoint)location inSampler:(RCTPointerSampler *)sampler
{
  [sampler handleHover:[RCTPointerTestHoverGestureRecognizer recognizerOfType:type at:location]];
}

- (void)_hoverWithType:(UITouchType)type at:(CGPoint)location
{
  [self _hoverWithType:type at:location inSampler:_sampler];
}

- (void)_endHoverWithType:(UITouchType)type
{
  RCTPointerTestHoverGestureRecognizer *recognizer =
      [RCTPointerTestHoverGestureRecognizer recognizerOfType:type at:CGPointZero];
  recognizer.testState = UIGestureRecognizerStateEnded;
  [_sampler handleHover:recognizer];
}

- (void)_waitUntilNoInputFollows
{
  // In the same queue as what the sampler delays, so that a slow simulator does not matter.
  XCTestExpectation *expectation = [self expectationWithDescription:@"No input follows"];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
    [expectation fulfill];
  });
  [self waitForExpectations:@[ expectation ] timeout:60];
}

/*
 * What was heard since the last call.
 */
- (NSArray<NSString *> *)_takeEvents
{
  NSMutableArray<NSString *> *events = [NSMutableArray new];
  for (const auto &line : renderer->lines) {
    [events addObject:@(line.c_str())];
  }
  renderer->lines.clear();
  return events;
}

#pragma mark - Fingers

- (void)testFingerExistsFromItsPressToItsRelease
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  auto pointerId = renderer->lastEvent.pointerId;
  [self _move:touch to:CGPointMake(12, 10)];
  [self _release:touch];

  XCTAssertEqualObjects([self _takeEvents], (@[
                          @"touch over box",
                          @"touch down box 10,10",
                          @"touch move box 12,10",
                          @"touch up box 12,10",
                          @"touch out box"
                        ]));

  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)]];
  XCTAssertNotEqual(renderer->lastEvent.pointerId, pointerId);
}

- (void)testFingerIsCapturedByWhatItPresses
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _takeEvents];

  // So nothing depends on what is under the finger, and to look it up would take most of the time.
  auto hitTestCount = _window.hitTestCount;
  [self _move:touch to:CGPointMake(110, 10)];
  XCTAssertEqual(_window.hitTestCount, hitTestCount);
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch move box 110,10" ]));
}

- (void)testFingerHasNoButtonsOfAMouse
{
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testButtonMask = UIEventButtonMaskSecondary;
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [_sampler touchesBegan:[NSSet setWithObject:touch] withEvent:event];

  XCTAssertEqual(renderer->lastEvent.buttons, 1);
}

- (void)testUIKitCancelsOneOfTwoFingers
{
  RCTPointerTestTouch *cancelled = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  RCTPointerTestTouch *resting = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(20, 10)];
  [self _press:cancelled];
  [self _press:resting];
  [self _takeEvents];

  [_sampler touchesCancelled:[NSSet setWithObject:cancelled] withEvent:[RCTPointerTestEvent new]];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch cancel box", @"touch out box" ]));
  [self _release:resting];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch up box 20,10", @"touch out box" ]));
}

- (void)testFingerNextToAllViewsIsOnTheRoot
{
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 200)]];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch over root", @"touch down root 10,200" ]));
}

- (void)testFingerOnAViewThatIsFlattenedIntoTheRoot
{
  namespace yoga = facebook::yoga;
  auto props = std::make_shared<ViewShadowNodeProps>();
  auto &style = props->yogaStyle;
  style.setPositionType(yoga::PositionType::Absolute);
  style.setPosition(yoga::Edge::Left, yoga::Style::Length::points(150));
  style.setPosition(yoga::Edge::Top, yoga::Style::Length::points(200));
  style.setDimension(yoga::Dimension::Width, yoga::Style::SizeLength::points(50));
  style.setDimension(yoga::Dimension::Height, yoga::Style::SizeLength::points(50));
  renderer->setProps(kFlattened, props);

  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(160, 210)]];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch over flattened", @"touch down flattened 160,210" ]));

  // The view of the sampler is in the middle of the root.
  _sampler.viewOriginOffset = CGPointMake(100, 0);
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(60, 210)]];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch over flattened", @"touch down flattened 160,210" ]));
}

- (void)testCoalescedAndPredictedTouches
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _takeEvents];

  touch.testLocation = CGPointMake(40, 10);
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testCoalescedTouches = @[
    [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(20, 10)],
    [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(30, 10)],
    [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(40, 10)],
  ];
  event.testPredictedTouches = @[ [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(50, 10)] ];
  [_sampler touchesMoved:[NSSet setWithObject:touch] withEvent:event];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch move box 40,10" ]));
  auto getPositions = [](const std::vector<W3CPointerEvent> &events) {
    auto positions = std::vector<Float>{};
    for (const auto &event : events) {
      positions.push_back(event.clientPoint.x);
    }
    return positions;
  };
  XCTAssertTrue(getPositions(renderer->lastEvent.coalescedEvents) == (std::vector<Float>{20, 30, 40}));
  XCTAssertTrue(getPositions(renderer->lastEvent.predictedEvents) == (std::vector<Float>{50}));
}

- (void)testPressureAndSizeThatAreNotMeasuredHaveTheirDefaults
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  XCTAssertEqual(renderer->lastEvent.pressure, 0.5);
  XCTAssertEqual(renderer->lastEvent.width, 1);

  touch.testForce = 2;
  touch.testMaximumPossibleForce = 8;
  touch.testMajorRadius = 6;
  [self _move:touch to:CGPointMake(11, 10)];
  XCTAssertEqual(renderer->lastEvent.pressure, 0.25);
  XCTAssertEqual(renderer->lastEvent.width, 12);
  XCTAssertEqual(renderer->lastEvent.height, 12);
}

- (void)testTouchesThatUIKitForgetsAreCancelled
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)];
  [self _takeEvents];

  [_sampler reset];
  [self _move:touch to:CGPointMake(20, 10)];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch cancel box", @"touch out box" ]));
}

- (void)testAnAlertCancelsWhatIsPressed
{
  [_window makeKeyWindow];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)];
  [self _takeEvents];

  // `RCTAlertController` has a window of its own.
  UIWindow *alertWindow = [[UIWindow alloc] initWithFrame:_window.bounds];
  [alertWindow makeKeyAndVisible];
  [self _move:touch to:CGPointMake(20, 10)];
  [self _release:touch];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch cancel box", @"touch out box" ]));

  // It closes while the next finger is down.
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)]];
  [self _takeEvents];
  [_window makeKeyWindow];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
  alertWindow.windowScene = nil;
}

#pragma mark - Mouse and pencil

- (void)testMouseIsNotCapturedByWhatItPresses
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _press:touch];
  XCTAssertEqual(renderer->lastEvent.pointerId, 1);
  [self _takeEvents];
  [self _move:touch to:CGPointMake(110, 10)];
  // While it is pressed, it is over the root when it leaves the window.
  [self _move:touch to:CGPointMake(-10, 10)];
  [self _move:touch to:CGPointMake(20, 10)];
  [self _release:touch];

  XCTAssertEqualObjects([self _takeEvents], (@[
                          @"mouse out box",
                          @"mouse over row",
                          @"mouse move row 110,10",
                          @"mouse out row",
                          @"mouse over root",
                          @"mouse move root -10,10",
                          @"mouse out root",
                          @"mouse over box",
                          @"mouse move box 20,10",
                          @"mouse up box 20,10"
                        ]));
}

- (void)testMouseHoversOnAfterAPress
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  // UIKit ends the hovering before each press.
  [self _endHoverWithType:UITouchTypeIndirectPointer];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testButtonMask = UIEventButtonMaskSecondary;
  event.testModifierFlags = UIKeyModifierShift;
  [_sampler touchesBegan:[NSSet setWithObject:touch] withEvent:event];
  XCTAssertEqual(renderer->lastEvent.buttons, 2);
  XCTAssertTrue(renderer->lastEvent.shiftKey);
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(15, 10)];
  [self _waitUntilNoInputFollows];
  [self _release:touch];
  // UIKit needs more than 100 ms to say that the mouse hovers again.
  [self _waitUntilNoInputFollows];
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)];
  [self _waitUntilNoInputFollows];

  XCTAssertEqualObjects([self _takeEvents], (@[
                          @"mouse over box",
                          @"mouse move box 10,10",
                          @"mouse down box 10,10",
                          @"mouse up box 10,10",
                          @"mouse move box 20,10"
                        ]));
}

- (void)testPencilHoversOnAfterAPress
{
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(10, 10)];
  [self _endHoverWithType:UITouchTypePencil];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(10, 10)];
  // The release can still have a force. The pencil that hovers has none, and that is no news.
  touch.testForce = 2;
  touch.testMaximumPossibleForce = 8;
  [self _press:touch];
  [self _release:touch];
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(10, 10)];
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(20, 10)];
  [self _waitUntilNoInputFollows];

  XCTAssertEqualObjects(
      [self _takeEvents],
      (@[ @"pen over box", @"pen move box 10,10", @"pen down box 10,10", @"pen up box 10,10", @"pen move box 20,10" ]));
}

- (void)testPencilGoesAwayAfterAPress
{
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(10, 10)];
  [self _endHoverWithType:UITouchTypePencil];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _takeEvents];

  [self _release:touch];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"pen up box 10,10" ]));
  [self _waitUntilNoInputFollows];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"pen cancel box", @"pen out box" ]));
}

- (void)testMouseLeavesWhenNoInputFollows
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _takeEvents];

  [self _endHoverWithType:UITouchTypeIndirectPointer];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
  [self _waitUntilNoInputFollows];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out box" ]));

  [self _endHoverWithType:UITouchTypeIndirectPointer];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
}

- (void)testMouseMovesToAnotherSurface
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  RCTPointerSampler *otherSampler = [self _addRootViewForViewWithTag:kOther];
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(20, 10) inSampler:otherSampler];
  // UIKit can end the hovering in the old one after that.
  [self _endHoverWithType:UITouchTypeIndirectPointer];
  [self _waitUntilNoInputFollows];

  XCTAssertEqualObjects([self _takeEvents], (@[
                          @"mouse over box",
                          @"mouse move box 10,10",
                          @"mouse out box",
                          @"mouse over other",
                          @"mouse move other 20,10"
                        ]));

  otherSampler.view.subviews.firstObject.hidden = YES;
  [RCTPointerSampler viewsDidChangeOnSurface:kOtherSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out other", @"mouse over other root" ]));
  [otherSampler detachFromView:otherSampler.view];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out other root" ]));
}

- (void)testPencilStaysTheSamePointerInAModal
{
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(10, 10)];
  auto pointerId = renderer->lastEvent.pointerId;
  RCTPointerSampler *modalSampler = [self _addRootViewForViewWithTag:kRow];
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(20, 10) inSampler:modalSampler];
  [self _endHoverWithType:UITouchTypePencil];
  [self _waitUntilNoInputFollows];

  XCTAssertEqual(renderer->lastEvent.pointerId, pointerId);
  XCTAssertEqualObjects(
      [self _takeEvents],
      (@[ @"pen over box", @"pen move box 10,10", @"pen out box", @"pen over row", @"pen move row 20,10" ]));
  [modalSampler detachFromView:modalSampler.view];
}

- (void)testButtonChangesDuringAPress
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _takeEvents];

  touch.testLocation = CGPointMake(30, 10);
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testButtonMask = UIEventButtonMaskPrimary | UIEventButtonMaskSecondary;
  event.testCoalescedTouches =
      @[ [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)], touch ];
  auto buttonsBefore = 0;
  renderer->listener = [&] { buttonsBefore = renderer->lastEvent.buttons; };
  [_sampler touchesMoved:[NSSet setWithObject:touch] withEvent:event];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse move box 20,10", @"mouse move box 30,10" ]));
  XCTAssertEqual(buttonsBefore, 1);
  XCTAssertEqual(renderer->lastEvent.buttons, 3);
  XCTAssertTrue(renderer->lastEvent.coalescedEvents.empty());
}

- (void)testButtonChangesAtOneMoment
{
  // The older reading is from before the press.
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(120, 10)];
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testButtonMask = UIEventButtonMaskPrimary;
  event.testCoalescedTouches =
      @[ [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(110, 10)], touch ];
  [_sampler touchesBegan:[NSSet setWithObject:touch] withEvent:event];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse over row", @"mouse down row 120,10" ]));

  // This time there is no older one.
  event.testButtonMask = UIEventButtonMaskPrimary | UIEventButtonMaskSecondary;
  event.testCoalescedTouches = @[ touch ];
  [_sampler touchesMoved:[NSSet setWithObject:touch] withEvent:event];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse move row 120,10" ]));
}

- (void)testPressAfterAReleaseThatGotLost
{
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)]];
  [self _takeEvents];
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)]];

  XCTAssertEqualObjects(
      [self _takeEvents], (@[ @"mouse cancel box", @"mouse out box", @"mouse over box", @"mouse down box 20,10" ]));
}

- (void)testButtonThatEventsDoNotKnow
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testButtonMask = UIEventButtonMaskForButtonNumber(6);
  [_sampler touchesBegan:[NSSet setWithObject:touch] withEvent:event];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse over box", @"mouse move box 10,10" ]));
  XCTAssertEqual(renderer->lastEvent.buttons, 0);
}

- (void)testListenerEndsThePointerWhileItsButtonsChange
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _takeEvents];

  touch.testLocation = CGPointMake(30, 10);
  RCTPointerTestEvent *event = [RCTPointerTestEvent new];
  event.testButtonMask = UIEventButtonMaskPrimary | UIEventButtonMaskSecondary;
  event.testCoalescedTouches =
      @[ [RCTPointerTestTouch touchOfType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)], touch ];
  RCTPointerSampler *sampler = _sampler;
  renderer->listener = [=] { [sampler reset]; };
  [_sampler touchesMoved:[NSSet setWithObject:touch] withEvent:event];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse move box 20,10", @"mouse cancel box", @"mouse out box" ]));
}

- (void)testPencilHasAnOrientation
{
  auto check = [&] {
    const auto &event = renderer->lastEvent;
    XCTAssertEqualWithAccuracy(event.altitudeAngle, M_PI_4, 0.001);
    XCTAssertEqualWithAccuracy(event.azimuthAngle, 3 * M_PI_2, 0.001);
    XCTAssertEqual(event.tiltX, 0);
    XCTAssertEqual(event.tiltY, -45);
    if (@available(iOS 17.5, *)) {
      XCTAssertEqual(event.twist, 270);
    }
  };

  RCTPointerTestHoverGestureRecognizer *recognizer =
      [RCTPointerTestHoverGestureRecognizer recognizerOfType:UITouchTypePencil at:CGPointMake(10, 10)];
  recognizer.testAltitudeAngle = M_PI_4;
  recognizer.testAzimuthAngle = -M_PI_2;
  // To the left. The specification counts to the right.
  recognizer.testRollAngle = M_PI_2;
  recognizer.testState = UIGestureRecognizerStateBegan;
  [_sampler handleHover:recognizer];
  check();

  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(10, 10)];
  touch.testAltitudeAngle = M_PI_4;
  touch.testAzimuthAngle = -M_PI_2;
  touch.testRollAngle = M_PI_2;
  [self _press:touch];
  check();
}

- (void)testAzimuthOfAPencilThatIsNotNegative
{
  for (auto angle : {0.0, M_PI_2}) {
    RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(10, 10)];
    touch.testAltitudeAngle = M_PI_4;
    touch.testAzimuthAngle = angle;
    [self _press:touch];
    XCTAssertEqualWithAccuracy(renderer->lastEvent.azimuthAngle, angle, 0.001);
    [self _release:touch];
  }
}

- (void)testValuesThatOnlySomePointersHave
{
  auto press = [&](UITouchType type) {
    RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:type at:CGPointMake(10, 10)];
    touch.testForce = 2;
    touch.testMaximumPossibleForce = 8;
    touch.testMajorRadius = 6;
    touch.testAltitudeAngle = M_PI_4;
    [self _press:touch];
    return renderer->lastEvent;
  };
  auto finger = press(UITouchTypeDirect);
  XCTAssertEqual(finger.pressure, 0.25);
  XCTAssertEqual(finger.width, 12);
  XCTAssertEqualWithAccuracy(finger.altitudeAngle, M_PI_2, 0.001);
  auto pencil = press(UITouchTypePencil);
  XCTAssertEqual(pencil.pressure, 0.25);
  XCTAssertEqual(pencil.width, 1);
  XCTAssertEqualWithAccuracy(pencil.altitudeAngle, M_PI_4, 0.001);
  auto mouse = press(UITouchTypeIndirectPointer);
  XCTAssertEqual(mouse.pressure, 0.5);
  XCTAssertEqual(mouse.width, 1);
  XCTAssertEqualWithAccuracy(mouse.altitudeAngle, M_PI_2, 0.001);

  [_sampler reset];
  RCTPointerTestHoverGestureRecognizer *recognizer =
      [RCTPointerTestHoverGestureRecognizer recognizerOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  recognizer.testAltitudeAngle = M_PI_4;
  [_sampler handleHover:recognizer];
  XCTAssertEqualWithAccuracy(renderer->lastEvent.altitudeAngle, M_PI_2, 0.001);
}

- (void)testTiltOfAPencilIsRoundedUp
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(10, 10)];
  // 18.5 degrees to the left.
  touch.testAltitudeAngle = 71.5 * M_PI / 180;
  touch.testAzimuthAngle = M_PI;
  [self _press:touch];

  XCTAssertEqual(renderer->lastEvent.tiltX, -18);
  XCTAssertEqual(renderer->lastEvent.tiltY, 0);
}

- (void)testPencilThatIsTooFarAwayIsCancelled
{
  [self _hoverWithType:UITouchTypePencil at:CGPointMake(10, 10)];
  [self _endHoverWithType:UITouchTypePencil];
  [self _waitUntilNoInputFollows];

  XCTAssertEqualObjects(
      [self _takeEvents], (@[ @"pen over box", @"pen move box 10,10", @"pen cancel box", @"pen out box" ]));
}

- (void)testPencilAndFingerAtTheSameTime
{
  // UIKit would ignore the pencil while a finger is down.
  XCTAssertFalse(_sampler.requiresExclusiveTouchType);

  RCTPointerTestTouch *finger = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  RCTPointerTestTouch *pencil = [RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(40, 10)];
  [self _press:finger];
  auto fingerId = renderer->lastEvent.pointerId;
  [self _press:pencil];
  auto pencilId = renderer->lastEvent.pointerId;
  XCTAssertNotEqual(pencilId, fingerId);
  [self _takeEvents];
  [self _move:pencil to:CGPointMake(50, 10)];
  [self _release:finger];
  [self _release:pencil];

  // The pencil has not hovered, so it is gone too.
  XCTAssertEqualObjects(
      [self _takeEvents],
      (@[ @"pen move box 50,10", @"touch up box 10,10", @"touch out box", @"pen up box 50,10", @"pen out box" ]));
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypePencil at:CGPointMake(40, 10)]];
  XCTAssertNotEqual(renderer->lastEvent.pointerId, pencilId);
}

#pragma mark - What happens around the pointers

- (void)testModifierKeys
{
  auto getHeardKeys = [] {
    const auto &heard = renderer->lastEvent;
    return std::vector<bool>{heard.ctrlKey, heard.shiftKey, heard.altKey, heard.metaKey};
  };
  auto getKeys = [&](UIKeyModifierFlags flags) {
    RCTPointerTestEvent *event = [RCTPointerTestEvent new];
    event.testModifierFlags = flags;
    RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
    [_sampler touchesBegan:[NSSet setWithObject:touch] withEvent:event];
    return getHeardKeys();
  };
  XCTAssertTrue(getKeys(UIKeyModifierControl) == (std::vector<bool>{true, false, false, false}));
  XCTAssertTrue(getKeys(UIKeyModifierShift) == (std::vector<bool>{false, true, false, false}));
  XCTAssertTrue(getKeys(UIKeyModifierAlternate) == (std::vector<bool>{false, false, true, false}));
  XCTAssertTrue(getKeys(UIKeyModifierCommand) == (std::vector<bool>{false, false, false, true}));

  RCTPointerTestHoverGestureRecognizer *recognizer =
      [RCTPointerTestHoverGestureRecognizer recognizerOfType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  recognizer.testModifierFlags = UIKeyModifierShift;
  [_sampler handleHover:recognizer];
  XCTAssertTrue(getHeardKeys() == (std::vector<bool>{false, true, false, false}));
}

- (void)testTimesOfTheEvents
{
  // UIKit only says when a touch was measured.
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)]];
  XCTAssertTrue(renderer->lastEvent.timeStamp == RCTHighResTimeStampFromSeconds(1));

  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)];
  auto now = HighResTimeStamp::now();
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(30, 10)];
  XCTAssertTrue(renderer->lastEvent.timeStamp >= now);

  now = HighResTimeStamp::now();
  _box.hidden = YES;
  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  XCTAssertTrue(renderer->lastEvent.timeStamp >= now);

  now = HighResTimeStamp::now();
  [_sampler reset];
  XCTAssertTrue(renderer->lastEvent.timeStamp >= now);
}

- (void)testViewsGetAllTouchesWithoutADelay
{
  XCTAssertFalse(_sampler.cancelsTouchesInView);
  XCTAssertFalse(_sampler.delaysTouchesEnded);
}

- (void)testRecognizersOfARootView
{
  // One for touches, one for a mouse that hovers, and one for a pencil.
  XCTAssertEqual(_rootView.gestureRecognizers.count, 3);
  XCTAssertEqualObjects(_rootView.gestureRecognizers[1].allowedTouchTypes, @[ @(UITouchTypeIndirectPointer) ]);
  XCTAssertEqualObjects(_rootView.gestureRecognizers[2].allowedTouchTypes, @[ @(UITouchTypePencil) ]);
  [_sampler detachFromView:_rootView];
  XCTAssertEqual(_rootView.gestureRecognizers.count, 0);
}

- (void)testAGestureTakesOverItsTouches
{
  RCTPointerTestPanGestureRecognizer *pan = _scrollView.testPanGestureRecognizer;
  RCTPointerTestTouch *panning = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(110, 50)];
  panning.testGestureRecognizers = @[ pan ];
  RCTPointerTestTouch *resting = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:panning];
  [self _press:resting];
  [self _takeEvents];

  XCTAssertFalse([_sampler canBePreventedByGestureRecognizer:pan]);
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch cancel row", @"touch out row" ]));

  for (auto state : {UIGestureRecognizerStateBegan, UIGestureRecognizerStateChanged}) {
    pan.testState = state;
    [self _move:panning to:CGPointMake(110, 30)];
    RCTPointerTestTouch *joining = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(120, 50)];
    joining.testGestureRecognizers = @[ pan ];
    [self _press:joining];
    [self _release:joining];
  }
  [self _release:panning];
  XCTAssertEqualObjects([self _takeEvents], (@[]));

  [self _move:resting to:CGPointMake(20, 10)];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch move box 20,10" ]));
}

- (void)testListenerRemovesARootViewWhileAGestureTakesOverItsTouches
{
  UIPanGestureRecognizer *pan = _scrollView.panGestureRecognizer;
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(110, 50)];
  touch.testGestureRecognizers = @[ pan ];
  [self _press:touch];
  RCTPointerSampler *otherSampler = [self _addRootViewForViewWithTag:kOther];
  RCTPointerTestTouch *otherTouch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  otherTouch.testGestureRecognizers = @[ pan ];
  [otherSampler touchesBegan:[NSSet setWithObject:otherTouch] withEvent:[RCTPointerTestEvent new]];
  [self _takeEvents];

  renderer->listener = [=] { [otherSampler detachFromView:otherSampler.view]; };
  XCTAssertFalse([_sampler canBePreventedByGestureRecognizer:pan]);

  XCTAssertEqualObjects(
      [self _takeEvents], (@[ @"touch cancel row", @"touch cancel other", @"touch out other", @"touch out row" ]));
}

- (void)testZoomingTakesOverItsTouches
{
  UIPinchGestureRecognizer *pinch = [UIPinchGestureRecognizer new];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  touch.testGestureRecognizers = @[ pinch ];
  [self _press:touch];
  [self _takeEvents];

  XCTAssertFalse([_sampler canBePreventedByGestureRecognizer:pinch]);
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch cancel box", @"touch out box" ]));
}

- (void)testALongPressLeavesItsTouches
{
  UIGestureRecognizer *longPress = [RCTPointerTestLongPressGestureRecognizer new];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  touch.testGestureRecognizers = @[ longPress ];
  [self _press:touch];
  XCTAssertFalse([_sampler canBePreventedByGestureRecognizer:longPress]);
  XCTAssertFalse([_sampler canPreventGestureRecognizer:longPress]);
  [self _release:touch];

  XCTAssertEqualObjects(
      [self _takeEvents], (@[ @"touch over box", @"touch down box 10,10", @"touch up box 10,10", @"touch out box" ]));
}

- (void)testViewWithoutAnEventEmitter
{
  // Like one that is about to go away.
  [self _addViewWithTag:99 frame:_box.bounds toView:_box];
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)]];

  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch over box", @"touch down box 10,10" ]));
}

- (void)testSurfaceInsideOfAnotherOne
{
  RCTPointerTestSurface *surface = [RCTPointerTestSurface new];
  RCTSurfaceView *surfaceView = [[RCTSurfaceView alloc] initWithSurface:(id<RCTSurfaceProtocol>)surface];
  surfaceView.frame = _box.bounds;
  [_box addSubview:surfaceView];
  RCTPointerSampler *innerSampler = [RCTPointerSampler new];
  [innerSampler attachToView:surfaceView];

  // UIKit gives the touch to both.
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
  [innerSampler touchesBegan:[NSSet setWithObject:touch] withEvent:[RCTPointerTestEvent new]];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch over other root", @"touch down other root 10,10" ]));
  [innerSampler detachFromView:surfaceView];
}

- (void)testSurfaceThatNoPresenterKnows
{
  _surfacePresenter.knowsNoSurface = YES;
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)]];

  XCTAssertEqualObjects([self _takeEvents], (@[]));
}

- (void)testAnotherRootViewKeepsItsTouches
{
  RCTPointerSampler *otherSampler = [self _addRootViewForViewWithTag:kOther];
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [otherSampler touchesBegan:[NSSet setWithObject:touch] withEvent:[RCTPointerTestEvent new]];
  [self _takeEvents];

  [_sampler reset];
  [_sampler detachFromView:_rootView];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
  [otherSampler detachFromView:otherSampler.view];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"touch cancel other", @"touch out other" ]));
}

- (void)testViewsChangeUnderAPointer
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(20, 10)]];
  [self _takeEvents];

  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[]));

  _box.hidden = YES;
  [RCTPointerSampler viewsDidChangeOnSurface:kOtherSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  // The finger stays on the box, which captures it.
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out box", @"mouse over root" ]));
}

- (void)testMouseRestsWhileTheRootViewMoves
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _takeEvents];

  // Like the window that it is in.
  _rootView.frame = CGRectOffset(_rootView.frame, -100, 0);
  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out box", @"mouse over row" ]));
  XCTAssertEqual(renderer->lastEvent.clientPoint.x, 110);
  XCTAssertEqual(renderer->lastEvent.screenPoint.x, 10);
}

- (void)testMouseLeavesWhenSomethingCoversTheRootView
{
  UIView *cover = [[UIView alloc] initWithFrame:_window.bounds];
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _takeEvents];

  [_window addSubview:cover];
  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out box" ]));

  // UIKit says when the mouse is back.
  [cover removeFromSuperview];
  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[]));
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse over box", @"mouse move box 10,10" ]));
}

- (void)testMouseLeavesWhenTheRootViewLeavesItsWindow
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _takeEvents];

  [_rootView removeFromSuperview];
  [RCTPointerSampler viewsDidChangeOnSurface:kSurface];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out box" ]));
  XCTAssertEqual(renderer->lastEvent.clientPoint.x, 10);
}

- (void)testRootViewGoesAway
{
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
  [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(20, 10)]];
  [self _takeEvents];

  [_sampler detachFromView:_rootView];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse out box", @"touch cancel box", @"touch out box" ]));
}

- (void)testReactNativeHasStopped
{
  UIPanGestureRecognizer *pan = _scrollView.panGestureRecognizer;
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(110, 10)];
  touch.testGestureRecognizers = @[ pan ];
  [self _press:touch];
  [self _takeEvents];

  auto uiManager = renderer->uiManager;
  uiManager->setPointerEventsBackend(nullptr);
  // While it reloads, a surface has no UIManager either.
  for (const auto &currentUIManager : {uiManager, std::shared_ptr<UIManager>{}}) {
    renderer->uiManager = currentUIManager;
    XCTAssertTrue([RCTPointerSampler canGestureRecognizer:pan beginInScrollView:_scrollView]);
    [self _move:touch to:CGPointMake(120, 10)];
    [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(10, 10)];
    [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)]];
    // Next to all views.
    [self _press:[RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 200)]];
    XCTAssertEqualObjects([self _takeEvents], (@[]));
  }
  renderer->uiManager = uiManager;
}

- (void)testReactNativeReloads
{
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(10, 10)];
  [self _press:touch];
  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(20, 10)];

  renderer = nullptr;
  renderer = std::make_unique<TestRenderer>();
  [self _move:touch to:CGPointMake(20, 10)];
  [self _release:touch];
  XCTAssertEqualObjects([self _takeEvents], (@[]));

  [self _hoverWithType:UITouchTypeIndirectPointer at:CGPointMake(30, 10)];
  XCTAssertEqualObjects([self _takeEvents], (@[ @"mouse over box", @"mouse move box 30,10" ]));
}

#pragma mark - Touch action

/*
 * Whether the scroll view can begin to pan with a finger that moved by a distance on its row.
 */
- (BOOL)_canPanWithTouchAction:(TouchAction)touchAction distance:(CGPoint)distance
{
  RCTPointerTestPanGestureRecognizer *pan = _scrollView.testPanGestureRecognizer;
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(150, 50)];
  touch.testGestureRecognizers = @[ pan ];
  pan.testTranslation = distance;
  renderer->setTouchAction(kRow, touchAction);
  [self _press:touch];
  BOOL canPan = [RCTPointerSampler canGestureRecognizer:pan beginInScrollView:_scrollView];
  [self _release:touch];
  return canPan;
}

- (void)testTouchActionLimitsThePanningOfAScrollView
{
  auto up = CGPointMake(1, -20);
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::Auto distance:up]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::None distance:up]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanX distance:up]);
  // A finger that moves up shows what is below.
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::PanDown distance:up]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanUp distance:up]);

  // The view only scrolls vertically, also with a finger that moves to the side.
  auto side = CGPointMake(20, -10);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanX distance:side]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanX | TouchAction::PanUp distance:side]);
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::PanX | TouchAction::PanDown distance:side]);
}

- (void)testTouchActionLimitsThePanningAlongTheAxesOfAScrollView
{
  auto up = CGPointMake(-10, -20);
  auto side = CGPointMake(-20, -10);

  // It only scrolls horizontally, also with a finger that moves up.
  _scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
  _scrollView.contentSize = CGSizeMake(1000, 100);
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::PanX distance:side]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanY distance:up]);

  // One whose content fits can still bounce.
  _scrollView.contentSize = CGSizeMake(10, 10);
  _scrollView.alwaysBounceHorizontal = YES;
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::PanX distance:side]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanY distance:up]);
  _scrollView.alwaysBounceHorizontal = NO;
  _scrollView.alwaysBounceVertical = YES;
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::PanY distance:up]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanX distance:side]);
}

- (void)testTouchActionLimitsThePanningOfARotatedScrollView
{
  auto props = std::make_shared<ViewShadowNodeProps>();
  props->transform = Transform::RotateZ(M_PI_2);
  renderer->setProps(kScroll, props);
  _scrollView.superview.transform = CGAffineTransformMakeRotation(M_PI_2);

  // For the views this is a finger that moves up, almost straight.
  auto right = CGPointMake(20, 1);
  XCTAssertTrue([self _canPanWithTouchAction:TouchAction::PanDown distance:right]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanUp distance:right]);
  XCTAssertFalse([self _canPanWithTouchAction:TouchAction::PanX distance:right]);
}

- (void)testTouchActionLimitsTheZoomingOfAScrollView
{
  _scrollView.maximumZoomScale = 3;
  UIPinchGestureRecognizer *pinch = _scrollView.pinchGestureRecognizer;
  XCTAssertNotNil(pinch);
  auto canZoom = [&](TouchAction touchAction) {
    RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(150, 50)];
    touch.testGestureRecognizers = @[ pinch ];
    renderer->setTouchAction(kRow, touchAction);
    [self _press:touch];
    BOOL result = [RCTPointerSampler canGestureRecognizer:pinch beginInScrollView:_scrollView];
    [self _release:touch];
    return result;
  };
  XCTAssertTrue(canZoom(TouchAction::Auto));
  XCTAssertTrue(canZoom(TouchAction::PinchZoom));
  XCTAssertFalse(canZoom(TouchAction::PanX | TouchAction::PanY));
}

- (void)testTouchActionLimitsNothingElse
{
  // Another gesture on the scroll view.
  UIPanGestureRecognizer *pan = [UIPanGestureRecognizer new];
  renderer->setTouchAction(kRow, TouchAction::None);
  RCTPointerTestTouch *touch = [RCTPointerTestTouch touchOfType:UITouchTypeDirect at:CGPointMake(150, 50)];
  touch.testGestureRecognizers = @[ pan ];
  [self _press:touch];
  XCTAssertTrue([RCTPointerSampler canGestureRecognizer:pan beginInScrollView:_scrollView]);
  // A gesture without a pointer, like scrolling with a wheel.
  XCTAssertTrue([RCTPointerSampler canGestureRecognizer:_scrollView.panGestureRecognizer
                                      beginInScrollView:_scrollView]);
}

@end

#endif // TARGET_OS_IOS
