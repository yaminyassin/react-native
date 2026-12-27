/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <XCTest/XCTest.h>

#import <React/RCTBridgeModule.h>
#import <ReactCommon/RCTTurboModule.h>
#import <ReactCommon/RCTTurboModuleManager.h>

using namespace facebook::react;

/** Asks for a method queue, but does not provide one. */
@interface RCTModuleWithoutMethodQueue : NSObject <RCTBridgeModule, RCTTurboModule>
@end

@implementation RCTModuleWithoutMethodQueue

@synthesize methodQueue = _methodQueue;

+ (NSString *)moduleName
{
  return @"ModuleWithoutMethodQueue";
}

- (std::shared_ptr<TurboModule>)getTurboModule:(const ObjCTurboModule::InitParams &)params
{
  return nullptr;
}

@end

@interface RCTTurboModuleManagerTests : XCTestCase <RCTTurboModuleManagerDelegate>
@end

@implementation RCTTurboModuleManagerTests {
  RCTTurboModuleManager *_manager;
}

- (void)setUp
{
  [super setUp];
  _manager = [[RCTTurboModuleManager alloc] initWithBridgeProxy:nil
                                          bridgeModuleDecorator:nil
                                                       delegate:self
                                                      jsInvoker:nullptr
                                  devMenuConfigurationDecorator:nil];
}

- (void)tearDown
{
  [_manager invalidate];
  _manager = nil;
  [super tearDown];
}

- (Class)getModuleClassFromName:(const char *)name
{
  return [RCTModuleWithoutMethodQueue class];
}

- (id<RCTTurboModule>)getModuleInstanceFromClass:(Class)moduleClass
{
  return nil;
}

- (dispatch_queue_t)methodQueueOf:(const char *)moduleName
{
  return [(id<RCTBridgeModule>)[_manager moduleForName:moduleName] methodQueue];
}

- (void)testNetworkingDoesNotWaitForOtherModules
{
  dispatch_semaphore_t otherModuleMayFinish = dispatch_semaphore_create(0);
  dispatch_async([self methodQueueOf:"OtherModule"], ^{
    dispatch_semaphore_wait(otherModuleMayFinish, DISPATCH_TIME_FOREVER);
  });

  XCTestExpectation *responseArrived = [self expectationWithDescription:@"Networking runs"];
  dispatch_async([self methodQueueOf:"Networking"], ^{
    [responseArrived fulfill];
  });
  XCTestExpectation *imageSizeRequested = [self expectationWithDescription:@"ImageLoader runs"];
  dispatch_async([self methodQueueOf:"ImageLoader"], ^{
    [imageSizeRequested fulfill];
  });

  [self waitForExpectations:@[ responseArrived, imageSizeRequested ] timeout:5];
  dispatch_semaphore_signal(otherModuleMayFinish);
}

- (void)testBlobsAreStoredBeforeTheyAreSentOrRead
{
  // The order of the calls to these modules counts, so they share a serial queue.
  XCTAssertNotNil([self methodQueueOf:"Networking"]);
  XCTAssertEqual([self methodQueueOf:"BlobModule"], [self methodQueueOf:"Networking"]);
  XCTAssertEqual([self methodQueueOf:"FileReaderModule"], [self methodQueueOf:"Networking"]);
}

- (void)testOtherModulesShareAQueue
{
  XCTAssertNotNil([self methodQueueOf:"OtherModule"]);
  XCTAssertEqual([self methodQueueOf:"AnotherModule"], [self methodQueueOf:"OtherModule"]);
}

@end
