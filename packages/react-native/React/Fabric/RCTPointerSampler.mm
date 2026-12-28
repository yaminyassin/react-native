/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import "RCTPointerSampler.h"

#if !TARGET_OS_TV

#import <React/RCTSurfaceProtocol.h>
#import <React/RCTSurfaceView.h>
#import <React/RCTUtils.h>
#import <react/renderer/pointerevents/PointerEventsBackend.h>
#import <react/renderer/uimanager/UIManager.h>

#import <algorithm>
#import <cmath>
#import <limits>
#import <memory>
#import <utility>
#import <vector>

#import "RCTConversions.h"
#import "RCTScheduler.h"
#import "RCTSurfacePresenter.h"
#import "RCTTouchableComponentViewProtocol.h"

using namespace facebook::react;

namespace {

/* Fingers and pencils get the numbers that follow. */
constexpr int kMousePointerId = 1;

/* The buttons that `MouseEvent.buttons` knows. UIKit has the same bits for them. */
constexpr int kMouseButtons = 0b11111;

/*
 * UIKit does not say whether a pointer that stops to hover is gone, or about to be pressed. It is gone when no input
 * follows for this long.
 */
constexpr auto kEndDelay = 50 * NSEC_PER_MSEC;

/*
 * A pointer on a root view, from the moment it appears until it is gone.
 */
struct Pointer {
  UITouchType type{UITouchTypeDirect};
  __weak RCTPointerSampler *sampler{nil};
  SurfaceId surfaceId{0};
  std::weak_ptr<PointerEventsBackend> backend;

  /* What was measured last. */
  W3CPointerEvent event;

  /* `nil` when nothing is pressed. */
  UITouch *touch{nil};
  bool hasHovered{false};
  dispatch_block_t scheduledEnd{nil};
};

using SharedPointer = std::shared_ptr<Pointer>;

/*
 * What is at a point of a root view.
 */
struct Hit {
  /*
   * The deepest node. `nullptr` when the point is outside of the root view, or when something else is above it there,
   * like a modal or a surface inside of this one.
   */
  std::shared_ptr<const ShadowNodeFamily> target;

  /* Where the point is in the target. */
  facebook::react::Point point;
};

/*
 * The pointers of all root views. A mouse or a pencil can move from one to another.
 */
std::vector<SharedPointer> &getPointers()
{
  static auto pointers = std::vector<SharedPointer>{};
  return pointers;
}

SharedPointer findPointer(UITouch *touch)
{
  auto &pointers = getPointers();
  auto iterator = std::ranges::find_if(pointers, [&](const auto &pointer) { return pointer->touch == touch; });
  return iterator == pointers.end() ? nullptr : *iterator;
}

/* There is only one mouse and one pencil. */
SharedPointer findPointer(UITouchType type)
{
  auto &pointers = getPointers();
  auto iterator = std::ranges::find(pointers, type, &Pointer::type);
  return iterator == pointers.end() ? nullptr : *iterator;
}

/* Whether a pointer is still there when it touches nothing. Not every pencil and iPad can tell. */
bool canHover(const Pointer &pointer)
{
  return pointer.type == UITouchTypeIndirectPointer || pointer.hasHovered;
}

/* Keeps a pointer whose end is scheduled. */
void keep(Pointer &pointer)
{
  if (pointer.scheduledEnd != nil) {
    dispatch_block_cancel(pointer.scheduledEnd);
    pointer.scheduledEnd = nil;
  }
}

bool forget(SharedPointer pointer)
{
  return std::erase(getPointers(), pointer) > 0;
}

void submit(const SharedPointer &pointer, PointerSample &&sample)
{
  auto backend = pointer->backend.lock();
  if (backend == nullptr) {
    // React Native has stopped, for example to reload.
    forget(pointer);
    return;
  }
  if (sample.isTargetKnown && sample.target == nullptr && pointer->touch == nil) {
    // It has left. UIKit says when it is back.
    forget(pointer);
  }
  sample.isDirect = pointer->type != UITouchTypeIndirectPointer;
  sample.canHover = canHover(*pointer);
  backend->handleSample(std::move(sample));
}

/*
 * Whether anything depends on what is under a pointer.
 */
bool needsTarget(const Pointer &pointer)
{
  auto backend = pointer.backend.lock();
  return backend == nullptr || backend->needsTarget(pointer.event.pointerId, pointer.event.buttons);
}

void end(SharedPointer pointer, bool isCancelled)
{
  if (forget(pointer)) {
    pointer->event.timeStamp = HighResTimeStamp::now();
    submit(pointer, {.event = pointer->event, .target = nullptr, .isCancelled = isCancelled});
  }
}

void scheduleEnd(const SharedPointer &pointer)
{
  keep(*pointer);
  auto weakPointer = std::weak_ptr<Pointer>(pointer);
  pointer->scheduledEnd = dispatch_block_create(static_cast<dispatch_block_flags_t>(0), ^{
    if (auto strongPointer = weakPointer.lock()) {
      // The specification cancels a pen that is too far away from the screen to be detected.
      end(strongPointer, strongPointer->type == UITouchTypePencil);
    }
  });
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, kEndDelay), dispatch_get_main_queue(), pointer->scheduledEnd);
}

/*
 * Panning and zooming take a pointer over, like in a browser. Other gestures, like the taps in a text field, do not.
 */
bool takesPointers(UIGestureRecognizer *gestureRecognizer)
{
  return [gestureRecognizer isKindOfClass:[UIPanGestureRecognizer class]] ||
      [gestureRecognizer isKindOfClass:[UIPinchGestureRecognizer class]];
}

/*
 * Whether a touch joins a gesture that is going on, for example as the second finger on a view that scrolls.
 */
bool isTaken(UITouch *touch)
{
  for (UIGestureRecognizer *recognizer in touch.gestureRecognizers) {
    if (takesPointers(recognizer) &&
        (recognizer.state == UIGestureRecognizerStateBegan || recognizer.state == UIGestureRecognizerStateChanged)) {
      return true;
    }
  }
  return false;
}

NSHashTable<RCTSurfacePresenter *> *getSurfacePresenters()
{
  static NSHashTable<RCTSurfacePresenter *> *surfacePresenters = [NSHashTable weakObjectsHashTable];
  return surfacePresenters;
}

/*
 * Finds what a view of React Native shows at a point. That can be a part of a text.
 */
std::shared_ptr<const ShadowNodeFamily> findNode(UIView *view, CGPoint point)
{
  if (![view respondsToSelector:@selector(touchEventEmitterAtPoint:)]) {
    return nullptr;
  }
  auto eventEmitter = [(id<RCTTouchableComponentViewProtocol>)view touchEventEmitterAtPoint:point];
  return eventEmitter != nullptr ? eventEmitter->getShadowNodeFamily() : nullptr;
}

/*
 * Finds which surface a root view shows. Only the views in it know that when it is the one of a modal.
 */
SurfaceId findSurface(UIView *view)
{
  if ([view isKindOfClass:[RCTSurfaceView class]]) {
    return static_cast<SurfaceId>(((RCTSurfaceView *)view).surface.rootTag);
  }
  if (auto node = findNode(view, CGPointZero)) {
    return node->getSurfaceId();
  }
  for (UIView *subview in view.subviews) {
    if (auto surfaceId = findSurface(subview)) {
      return surfaceId;
    }
  }
  return 0;
}

std::shared_ptr<PointerEventsBackend> findBackend(SurfaceId surfaceId)
{
  for (RCTSurfacePresenter *surfacePresenter in getSurfacePresenters()) {
    if ([surfacePresenter surfaceForRootTag:surfaceId] != nil) {
      auto uiManager = surfacePresenter.scheduler.uiManager;
      return uiManager != nullptr ? uiManager->getPointerEventsBackend() : nullptr;
    }
  }
  return nullptr;
}

/*
 * Views can be rotated.
 */
facebook::react::Point convertDistance(CGPoint distance, UIView *fromView, UIView *toView)
{
  auto start = [fromView convertPoint:CGPointZero toView:toView];
  auto end = [fromView convertPoint:distance toView:toView];
  return RCTPointFromCGPoint(CGPointMake(end.x - start.x, end.y - start.y));
}

void setModifiers(W3CPointerEvent &event, UIKeyModifierFlags flags)
{
  event.ctrlKey = (flags & UIKeyModifierControl) != 0;
  event.shiftKey = (flags & UIKeyModifierShift) != 0;
  event.altKey = (flags & UIKeyModifierAlternate) != 0;
  event.metaKey = (flags & UIKeyModifierCommand) != 0;
}

/*
 * UIKit measures the angles as the specification does, but the azimuth goes from -π to π, and the roll is clockwise
 * when it is negative.
 */
void setOrientation(W3CPointerEvent &event, CGFloat altitudeAngle, CGFloat azimuthAngle, CGFloat rollAngle)
{
  event.altitudeAngle = static_cast<Float>(altitudeAngle);
  event.azimuthAngle = static_cast<Float>(azimuthAngle < 0 ? azimuthAngle + 2 * M_PI : azimuthAngle);
  event.twist = (static_cast<int>(std::lround(-rollAngle * 180 / M_PI)) % 360 + 360) % 360;
}

} // namespace

@implementation RCTPointerSampler {
  NSArray<UIHoverGestureRecognizer *> *_hoverGestureRecognizers;
}

- (instancetype)init
{
  if (self = [super initWithTarget:nil action:nil]) {
    self.cancelsTouchesInView = NO;
    self.delaysTouchesEnded = NO;
    // A pencil draws while a hand rests on the screen.
    self.requiresExclusiveTouchType = NO;
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(windowDidResignKey:)
                                                 name:UIWindowDidResignKeyNotification
                                               object:nil];
  }
  return self;
}

- (void)attachToView:(UIView *)view
{
  [view addGestureRecognizer:self];

  NSMutableArray<UIHoverGestureRecognizer *> *hoverGestureRecognizers = [NSMutableArray new];
  for (NSNumber *touchType in @[ @(UITouchTypeIndirectPointer), @(UITouchTypePencil) ]) {
    UIHoverGestureRecognizer *recognizer = [[UIHoverGestureRecognizer alloc] initWithTarget:self
                                                                                     action:@selector(handleHover:)];
    recognizer.allowedTouchTypes = @[ touchType ];
    [view addGestureRecognizer:recognizer];
    [hoverGestureRecognizers addObject:recognizer];
  }
  _hoverGestureRecognizers = hoverGestureRecognizers;
}

- (void)detachFromView:(UIView *)view
{
  for (const auto &pointer : std::vector<SharedPointer>(getPointers())) {
    if (pointer->sampler == self) {
      end(pointer, pointer->touch != nil);
    }
  }
  [view removeGestureRecognizer:self];
  for (UIHoverGestureRecognizer *recognizer in _hoverGestureRecognizers) {
    [view removeGestureRecognizer:recognizer];
  }
}

#pragma mark - Touches

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [super touchesBegan:touches withEvent:event];
  for (UITouch *touch in touches) {
    if (isTaken(touch)) {
      continue;
    }
    if (auto target = [self _hitTest:[touch locationInView:self.view]].target) {
      auto pointer = [self _findOrAddPointerOfType:touch.type target:target];
      pointer->touch = touch;
      [self _sendTouch:touch ofPointer:pointer withEvent:event];
    }
  }
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [super touchesMoved:touches withEvent:event];
  for (UITouch *touch in touches) {
    if (auto pointer = findPointer(touch)) {
      [self _sendTouch:touch ofPointer:pointer withEvent:event];
    }
  }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [super touchesEnded:touches withEvent:event];
  for (UITouch *touch in touches) {
    if (auto pointer = findPointer(touch)) {
      [self _sendTouch:touch ofPointer:pointer withEvent:event];
    }
  }
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [super touchesCancelled:touches withEvent:event];
  for (UITouch *touch in touches) {
    if (auto pointer = findPointer(touch)) {
      end(pointer, true);
    }
  }
}

/*
 * UIKit says no more about the touches, for example after `enabled` was changed.
 */
- (void)reset
{
  [super reset];
  [self _cancelTouches];
}

/*
 * An alert has opened in a window of its own. This cancels what is pressed below it, like in a browser.
 */
- (void)windowDidResignKey:(NSNotification *)notification
{
  if (notification.object == self.view.window) {
    [self _cancelTouches];
  }
}

- (void)_cancelTouches
{
  for (const auto &pointer : std::vector<SharedPointer>(getPointers())) {
    if (pointer->sampler == self && pointer->touch != nil) {
      end(pointer, true);
    }
  }
}

- (BOOL)canPreventGestureRecognizer:(UIGestureRecognizer *)preventedGestureRecognizer
{
  return NO;
}

/*
 * UIKit asks this when another gesture begins.
 */
- (BOOL)canBePreventedByGestureRecognizer:(UIGestureRecognizer *)preventingGestureRecognizer
{
  if (takesPointers(preventingGestureRecognizer)) {
    for (const auto &pointer : std::vector<SharedPointer>(getPointers())) {
      if ([pointer->touch.gestureRecognizers containsObject:preventingGestureRecognizer]) {
        end(pointer, true);
      }
    }
  }
  return NO;
}

#pragma mark - Hovering

- (void)handleHover:(UIHoverGestureRecognizer *)recognizer
{
  auto type = static_cast<UITouchType>(recognizer.allowedTouchTypes.firstObject.integerValue);
  auto pointer = findPointer(type);
  if (pointer != nullptr && pointer->touch != nil) {
    // The touch says more.
    return;
  }

  auto location = [recognizer locationInView:self.view];
  auto isHovering =
      recognizer.state == UIGestureRecognizerStateBegan || recognizer.state == UIGestureRecognizerStateChanged;
  auto hit = isHovering ? [self _hitTest:location] : Hit{};
  if (hit.target == nullptr) {
    if (pointer != nullptr && pointer->sampler == self) {
      scheduleEnd(pointer);
    }
    return;
  }

  pointer = [self _findOrAddPointerOfType:type target:hit.target];
  pointer->hasHovered = true;
  auto &event = pointer->event;
  event.timeStamp = HighResTimeStamp::now();
  [self _setLocation:location ofEvent:event];
  setModifiers(event, recognizer.modifierFlags);
  if (type == UITouchTypePencil) {
    if (@available(iOS 16.4, *)) {
      auto rollAngle = CGFloat{0};
      if (@available(iOS 17.5, *)) {
        rollAngle = recognizer.rollAngle;
      }
      setOrientation(event, recognizer.altitudeAngle, [recognizer azimuthAngleInView:self.view], rollAngle);
    }
  }
  submit(pointer, {.event = event, .target = hit.target, .targetPoint = hit.point});
}

#pragma mark - Pointers

/*
 * Finds a pointer that hovers, or adds a new one.
 */
- (SharedPointer)_findOrAddPointerOfType:(UITouchType)type
                                  target:(const std::shared_ptr<const ShadowNodeFamily> &)target
{
  auto surfaceId = target->getSurfaceId();
  auto backend = findBackend(surfaceId);
  if (type != UITouchTypeDirect) {
    if (auto pointer = findPointer(type)) {
      if (pointer->touch == nil && pointer->surfaceId == surfaceId && pointer->backend.lock() == backend) {
        keep(*pointer);
        // A modal has a root view of its own.
        pointer->sampler = self;
        return pointer;
      }
      // It was on another surface, or has lost its release.
      end(pointer, pointer->touch != nil);
    }
  }

  static auto lastPointerId = kMousePointerId;
  auto pointer = std::make_shared<Pointer>();
  pointer->type = type;
  pointer->sampler = self;
  pointer->surfaceId = surfaceId;
  pointer->backend = backend;
  if (type == UITouchTypeIndirectPointer) {
    pointer->event.pointerId = kMousePointerId;
    pointer->event.pointerType = "mouse";
  } else {
    pointer->event.pointerId = ++lastPointerId;
    pointer->event.pointerType = type == UITouchTypePencil ? "pen" : "touch";
  }
  getPointers().push_back(pointer);
  return pointer;
}

- (Hit)_hitTest:(CGPoint)location
{
  UIView *rootView = self.view;
  UIView *view = [rootView.window hitTest:[rootView convertPoint:location toView:nil] withEvent:nil];
  auto hit = Hit{};
  for (; view != nil; view = view.superview) {
    if (hit.target == nullptr) {
      auto point = [rootView convertPoint:location toView:view];
      hit = {.target = findNode(view, point), .point = RCTPointFromCGPoint(point)};
    }
    if (view == rootView) {
      if (hit.target == nullptr) {
        auto surfaceId = findSurface(rootView);
        auto backend = findBackend(surfaceId);
        hit = {
            .target = backend != nullptr ? backend->getRoot(surfaceId) : nullptr,
            .point = [self _getClientPoint:location]};
      }
      return hit;
    }
    if ([view isKindOfClass:[RCTSurfaceView class]]) {
      break;
    }
  }
  return {};
}

+ (void)viewsDidChangeOnSurface:(ReactTag)rootTag
{
  for (const auto &pointer : std::vector<SharedPointer>(getPointers())) {
    // It does not matter what is under a finger, because the node that was pressed captures it.
    if (pointer->surfaceId != rootTag || pointer->type == UITouchTypeDirect) {
      continue;
    }
    auto &event = pointer->event;
    auto sample = PointerSample{.target = nullptr};
    RCTPointerSampler *sampler = pointer->sampler;
    UIView *rootView = sampler.view;
    if (UIWindow *window = rootView.window) {
      // The place on the screen is still the same, but the window can have moved.
      auto location = [rootView convertPoint:RCTCGPointFromPoint(event.screenPoint)
                         fromCoordinateSpace:window.screen.coordinateSpace];
      event.clientPoint = [sampler _getClientPoint:location];
      [sampler _setTargetAtLocation:location ofSample:sample ofPointer:*pointer];
    }
    event.timeStamp = HighResTimeStamp::now();
    sample.event = event;
    submit(pointer, std::move(sample));
  }
}

+ (void)addSurfacePresenter:(RCTSurfacePresenter *)surfacePresenter
{
  RCTExecuteOnMainQueue(^{
    [getSurfacePresenters() addObject:surfacePresenter];
  });
}

#pragma mark - Samples

/*
 * Submits what UIKit says about a touch that was pressed, moved or released.
 */
- (void)_sendTouch:(UITouch *)touch ofPointer:(const SharedPointer &)pointer withEvent:(UIEvent *)event
{
  // The last one is the touch itself.
  NSArray<UITouch *> *readings = [event coalescedTouchesForTouch:touch] ?: @[ touch ];
  auto isReleased = touch.phase == UITouchPhaseEnded;
  auto buttons = isReleased ? 0 : 1;
  if (!isReleased && touch.type == UITouchTypeIndirectPointer && event.buttonMask != 0) {
    buttons = static_cast<int>(event.buttonMask & kMouseButtons);
  }
  if (buttons != pointer->event.buttons) {
    if (readings.count > 1 && pointer->event.buttons != 0) {
      // The older ones are from before the buttons changed.
      [self _submitReadings:[readings subarrayWithRange:NSMakeRange(0, readings.count - 1)]
           predictedTouches:@[]
                  ofPointer:pointer
                  withEvent:event];
      if (findPointer(touch) != pointer) {
        // A native listener has ended it.
        return;
      }
    }
    readings = @[ touch ];
    pointer->event.buttons = buttons;
  }

  if (isReleased) {
    pointer->touch = nil;
    if (!canHover(*pointer)) {
      // The backend knows that it is gone after this.
      forget(pointer);
    } else if (touch.type == UITouchTypePencil) {
      // UIKit says next that the pencil hovers, if it still does. The mouse is there in any case.
      scheduleEnd(pointer);
    }
  }
  [self _submitReadings:readings
       predictedTouches:[event predictedTouchesForTouch:touch]
              ofPointer:pointer
              withEvent:event];
}

/*
 * @param readings the values of a touch at different times, the last ones at the end
 */
- (void)_submitReadings:(NSArray<UITouch *> *)readings
       predictedTouches:(NSArray<UITouch *> *)predictedTouches
              ofPointer:(const SharedPointer &)pointer
              withEvent:(UIEvent *)event
{
  auto coalescedEvents = std::vector<W3CPointerEvent>{};
  for (UITouch *reading in readings) {
    [self _setValuesOfTouch:reading ofEvent:pointer->event withEvent:event];
    if (readings.count > 1) {
      coalescedEvents.push_back(pointer->event);
    }
  }

  auto sample = PointerSample{.event = pointer->event};
  sample.event.coalescedEvents = std::move(coalescedEvents);
  [self _setTargetAtLocation:[readings.lastObject locationInView:self.view] ofSample:sample ofPointer:*pointer];
  for (UITouch *reading in predictedTouches) {
    auto &predictedEvent = sample.event.predictedEvents.emplace_back(pointer->event);
    [self _setValuesOfTouch:reading ofEvent:predictedEvent withEvent:event];
  }
  submit(pointer, std::move(sample));
}

/*
 * To find what is under a pointer takes longer than all the rest.
 */
- (void)_setTargetAtLocation:(CGPoint)location ofSample:(PointerSample &)sample ofPointer:(const Pointer &)pointer
{
  sample.isTargetKnown = needsTarget(pointer);
  if (sample.isTargetKnown) {
    auto hit = [self _hitTest:location];
    sample.target = hit.target;
    sample.targetPoint = hit.point;
  }
}

- (void)_setValuesOfTouch:(UITouch *)touch ofEvent:(W3CPointerEvent &)event withEvent:(UIEvent *)uiEvent
{
  event.timeStamp = RCTHighResTimeStampFromSeconds(touch.timestamp);
  [self _setLocation:[touch preciseLocationInView:self.view] ofEvent:event];
  setModifiers(event, uiEvent.modifierFlags);

  // A mouse has no contact with the screen, and only a pencil has angles.
  auto hasForce = touch.type != UITouchTypeIndirectPointer && touch.maximumPossibleForce > 0;
  event.pressure = hasForce ? static_cast<Float>(std::clamp(touch.force / touch.maximumPossibleForce, 0.0, 1.0))
                            : std::numeric_limits<Float>::quiet_NaN();
  if (touch.type == UITouchTypeDirect && touch.majorRadius > 0) {
    event.width = static_cast<Float>(2 * touch.majorRadius);
    event.height = event.width;
  }
  if (touch.type == UITouchTypePencil) {
    auto rollAngle = CGFloat{0};
    if (@available(iOS 17.5, *)) {
      rollAngle = touch.rollAngle;
    }
    setOrientation(event, touch.altitudeAngle, [touch azimuthAngleInView:self.view], rollAngle);
  }
}

- (facebook::react::Point)_getClientPoint:(CGPoint)location
{
  return RCTPointFromCGPoint(CGPointMake(location.x + _viewOriginOffset.x, location.y + _viewOriginOffset.y));
}

- (void)_setLocation:(CGPoint)location ofEvent:(W3CPointerEvent &)event
{
  UIView *rootView = self.view;
  event.clientPoint = [self _getClientPoint:location];
  event.screenPoint = RCTPointFromCGPoint([rootView convertPoint:location
                                               toCoordinateSpace:rootView.window.screen.coordinateSpace]);
}

#pragma mark - Touch action

+ (BOOL)canGestureRecognizer:(UIGestureRecognizer *)gestureRecognizer beginInScrollView:(UIScrollView *)scrollView
{
  auto isPan = gestureRecognizer == scrollView.panGestureRecognizer;
  if (!isPan && gestureRecognizer != scrollView.pinchGestureRecognizer) {
    return YES;
  }

  auto viewTag = static_cast<Tag>(scrollView.superview.tag);
  auto distance = [scrollView.panGestureRecognizer translationInView:scrollView];
  // A scroll view with one axis pans along it, in whichever direction the gesture begins.
  auto distanceOnAxis = distance;
  auto size = UIEdgeInsetsInsetRect(scrollView.bounds, scrollView.adjustedContentInset).size;
  if (!scrollView.alwaysBounceHorizontal && scrollView.contentSize.width <= size.width) {
    distanceOnAxis.x = 0;
  }
  if (!scrollView.alwaysBounceVertical && scrollView.contentSize.height <= size.height) {
    distanceOnAxis.y = 0;
  }

  for (const auto &pointer : getPointers()) {
    auto backend = pointer->backend.lock();
    if (backend == nullptr || ![pointer->touch.gestureRecognizers containsObject:gestureRecognizer]) {
      continue;
    }
    auto pointerId = pointer->event.pointerId;
    auto canPan = [&](CGPoint distance) {
      return backend->canPan(pointerId, viewTag, convertDistance(distance, scrollView, pointer->sampler.view));
    };
    if (isPan ? !canPan(distance) || !canPan(distanceOnAxis) : !backend->canZoom(pointerId, viewTag)) {
      return NO;
    }
  }
  return YES;
}

@end

#endif // !TARGET_OS_TV
