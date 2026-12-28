/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <UIKit/UIKit.h>
#import <XCTest/XCTest.h>

#import <React/RCTTiming.h>

static constexpr NSTimeInterval kFrame = 1.0 / 60.0;

/**
 * Timers while the display link is off, because the app is inactive or in the background.
 *
 * No test expects a minimum speed. A slow machine makes fewer calls, so the upper limits come from the
 * time that really passed, and two calls are enough to know that a loop is alive.
 */
@interface RCTTimingBackgroundTests : XCTestCase <RCTTimingDelegate>
@end

@implementation RCTTimingBackgroundTests {
  RCTTiming *_timing;
  NSMutableDictionary<NSNumber *, dispatch_block_t> *_callbacks;
  uint32_t _lastTimerID;
  /** The timers in the order of their calls. */
  NSMutableArray<NSNumber *> *_called;
  /** How often each loop was called. */
  NSCountedSet<NSString *> *_calls;
}

- (void)setUp
{
  [super setUp];
  _callbacks = [NSMutableDictionary new];
  _called = [NSMutableArray new];
  _calls = [NSCountedSet new];
  _timing = [[RCTTiming alloc] initWithDelegate:self];
}

- (void)tearDown
{
  // The whole app has heard that it is inactive.
  [self post:UIApplicationDidBecomeActiveNotification];
  [_timing invalidate];
  _timing = nil;
  _callbacks = nil;
  [super tearDown];
}

#pragma mark - RCTTimingDelegate

- (void)callTimers:(NSArray<NSNumber *> *)timers
{
  [_called addObjectsFromArray:timers];
  // JavaScript also runs the callbacks after the frame, one after the other.
  for (NSNumber *timerID in timers) {
    [[NSRunLoop currentRunLoop] performBlock:^{
      if (dispatch_block_t callback = self->_callbacks[timerID]) {
        callback();
      }
    }];
  }
}

- (void)immediatelyCallTimer:(NSNumber *)callbackID
{
}

- (void)callIdleCallbacks:(NSNumber *)absoluteFrameStartMS
{
}

#pragma mark - Timers

- (NSNumber *)timerIDForCallback:(nullable dispatch_block_t)callback
{
  NSNumber *timerID = @(++_lastTimerID);
  _callbacks[timerID] = callback;
  return timerID;
}

- (void)createTimeout:(NSTimeInterval)delay callback:(nullable dispatch_block_t)callback
{
  NSNumber *timerID = [self timerIDForCallback:callback];
  [_timing createTimerForNextFrame:timerID duration:delay jsSchedulingTime:nil repeats:NO];
}

- (NSNumber *)requestAnimationFrame:(nullable dispatch_block_t)callback
{
  NSNumber *timerID = [self timerIDForCallback:callback];
  [_timing createTimerForAnimationFrame:timerID];
  return timerID;
}

- (void)startInterval:(NSTimeInterval)delay name:(NSString *)name
{
  NSNumber *timerID = [self timerIDForCallback:^{
    [self->_calls addObject:name];
  }];
  [_timing createTimerForNextFrame:timerID duration:delay jsSchedulingTime:nil repeats:YES];
}

- (void)startAnimationLoop
{
  [self requestAnimationFrame:^{
    [self->_calls addObject:@"animation"];
    [self startAnimationLoop];
  }];
}

- (void)startTimeoutChain:(NSUInteger)steps done:(XCTestExpectation *)done
{
  [self createTimeout:0
             callback:^{
               if (steps == 1) {
                 [done fulfill];
               } else {
                 [self startTimeoutChain:steps - 1 done:done];
               }
             }];
}

#pragma mark - Running

- (void)post:(NSNotificationName)name
{
  [[NSNotificationCenter defaultCenter] postNotificationName:name object:nil];
}

/** What RCTDisplayLink does on every frame. */
- (void)displayFrame
{
  if (!_timing.paused) {
    [_timing didUpdateFrame:nil];
  }
}

- (void)runFor:(NSTimeInterval)duration
{
  [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:duration]];
}

- (void)checkCallsPerFrameSince:(NSTimeInterval)start
{
  // The time can begin and end within a frame, and the first call doesn't always wait for one.
  NSUInteger limit = static_cast<NSUInteger>((CACurrentMediaTime() - start) / kFrame) + 2;
  for (NSString *name in _calls) {
    XCTAssertLessThanOrEqual([_calls countForObject:name], limit, @"%@", name);
  }
}

/** The app becomes inactive and then active again. The loops have to go on in both states, once per frame. */
- (void)checkLoops:(NSArray<NSString *> *)names
{
  _calls = [NSCountedSet new];
  NSTimeInterval start = CACurrentMediaTime();
  [self post:UIApplicationWillResignActiveNotification];
  [self runFor:0.3];
  XCTAssertTrue(_timing.paused);
  [self checkCallsPerFrameSince:start];
  for (NSString *name in names) {
    XCTAssertGreaterThanOrEqual([_calls countForObject:name], 2u, @"%@", name);
  }

  [self post:UIApplicationDidBecomeActiveNotification];
  XCTAssertFalse(_timing.paused);
  // The next call can still wait for a time that was set before.
  [self runFor:0.025];
  _calls = [NSCountedSet new];
  for (int i = 0; i < 10; i++) {
    [self displayFrame];
    [self runFor:0.025];
  }
  for (NSString *name in names) {
    XCTAssertEqual([_calls countForObject:name], 10u, @"%@", name);
  }
}

#pragma mark - Tests

- (void)testAnimationLoopRunsOncePerFrame
{
  // Alone, so that no other timer can wake it up.
  [self startAnimationLoop];
  [self checkLoops:@[ @"animation" ]];
}

- (void)testShortIntervalRunsOncePerFrame
{
  [self startInterval:0.016 name:@"interval 16"];
  [self checkLoops:@[ @"interval 16" ]];
}

- (void)testLoopsSurviveManySwitches
{
  [self startAnimationLoop];
  [self startInterval:0.016 name:@"interval 16"];
  [self startInterval:0.02 name:@"interval 20"];
  for (int i = 0; i < 100; i++) {
    [self post:UIApplicationWillResignActiveNotification];
    [self runFor:0.001 * (i % 4)];
    [self post:UIApplicationDidBecomeActiveNotification];
    [self displayFrame];
    [self runFor:0.001 * (i % 3)];
  }
  [self checkLoops:@[ @"animation", @"interval 16", @"interval 20" ]];
}

- (void)testAnimationFramesKeepTheirOrder
{
  [self post:UIApplicationWillResignActiveNotification];
  for (int i = 0; i < 10; i++) {
    [self startAnimationLoop];
  }
  [self runFor:0.1];

  // Every request gets a higher ID.
  XCTAssertGreaterThanOrEqual(_called.count, 10u);
  XCTAssertEqualObjects(_called, [_called sortedArrayUsingSelector:@selector(compare:)]);
}

- (void)testAnimationFramesKeepTheirOrderWhenTheAppBecomesActive
{
  [self post:UIApplicationWillResignActiveNotification];
  NSNumber *first = [self requestAnimationFrame:nil];
  [self post:UIApplicationDidBecomeActiveNotification];
  NSNumber *second = [self requestAnimationFrame:nil];

  // The first one can still wait for a time that was set before.
  [self displayFrame];
  [self runFor:2 * kFrame];
  [self displayFrame];

  XCTAssertEqualObjects(_called, (@[ first, second ]));
}

- (void)testAnimationFramesShareOneWakeUp
{
  [self post:UIApplicationWillResignActiveNotification];
  [self requestAnimationFrame:nil];

  // Setting the sleep timer again can wake up another thread.
  NSTimer *sleepTimer = [_timing valueForKey:@"sleepTimer"];
  NSDate *date = [NSDate dateWithTimeIntervalSinceNow:60];
  sleepTimer.fireDate = date;
  [self requestAnimationFrame:nil];

  XCTAssertEqualObjects(sleepTimer.fireDate, date);
}

- (void)testCancelledAnimationFrameDoesNotHoldUpOtherTimers
{
  XCTestExpectation *timeout = [self expectationWithDescription:@"timeout"];
  [self post:UIApplicationWillResignActiveNotification];

  NSNumber *cancelled = [self requestAnimationFrame:nil];
  [_timing deleteTimer:cancelled.doubleValue];
  [self createTimeout:0.05
             callback:^{
               [timeout fulfill];
             }];

  [self waitForExpectations:@[ timeout ] timeout:10];
  XCTAssertFalse([_called containsObject:cancelled]);
}

- (void)testTimeoutsWithoutDelayDoNotWaitForFrames
{
  XCTestExpectation *steps = [self expectationWithDescription:@"1,000 steps"];
  [self post:UIApplicationWillResignActiveNotification];
  [self startAnimationLoop];
  [self startInterval:0.016 name:@"interval 16"];

  // With one step per frame, they would take 17 seconds.
  NSTimeInterval start = CACurrentMediaTime();
  [self startTimeoutChain:1000 done:steps];
  [self waitForExpectations:@[ steps ] timeout:10];

  // The steps must not take the loops with them.
  [self checkCallsPerFrameSince:start];
}

- (void)testTimeoutWithoutDelayDoesNotWaitForOverdueFrame
{
  XCTestExpectation *timeout = [self expectationWithDescription:@"timeout"];
  [self post:UIApplicationWillResignActiveNotification];
  [self startAnimationLoop];

  // In the background, iOS holds back the sleep timer that waits for the frame.
  NSTimer *sleepTimer = [_timing valueForKey:@"sleepTimer"];
  XCTAssertNotNil(sleepTimer);
  sleepTimer.fireDate = [NSDate dateWithTimeIntervalSinceNow:60];
  [NSThread sleepForTimeInterval:2 * kFrame];
  [self createTimeout:0
             callback:^{
               [timeout fulfill];
             }];

  [self waitForExpectations:@[ timeout ] timeout:10];
}

- (void)testLongTimeoutIsNotLateAfterTheDeviceSlept
{
  [self createTimeout:60 callback:nil];
  NSTimer *sleepTimer = [_timing valueForKey:@"sleepTimer"];
  XCTAssertNotNil(sleepTimer);
  [self post:UIApplicationWillResignActiveNotification];

  // The clock of the run loop stands still while the device sleeps, so the sleep timer is late afterwards.
  sleepTimer.fireDate = [NSDate dateWithTimeIntervalSinceNow:90];
  [self post:UIApplicationDidBecomeActiveNotification];
  [self displayFrame];

  // Only the sleep timer wakes the timers up again.
  XCTAssertTrue(_timing.paused);
  XCTAssertLessThanOrEqual(sleepTimer.fireDate.timeIntervalSinceNow, 60);
}

@end
