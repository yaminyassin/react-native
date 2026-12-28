/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <XCTest/XCTest.h>

#import <FBReactNativeSpec/FBReactNativeSpec.h>
#import <React/RCTFileRequestHandler.h>
#import <React/RCTNetworking.h>

/**
 * Hands the events for JavaScript to the test.
 */
@interface RCTNetworkingWithEventBlock : RCTNetworking
@property (atomic, copy) void (^eventBlock)(NSString *name, NSArray *body);
@end

@implementation RCTNetworkingWithEventBlock

- (void)sendEventWithName:(NSString *)name body:(id)body
{
  self.eventBlock(name, body);
}

@end

/**
 * Stands in for the network and answers every request with "OK". Files are still read by RCTFileRequestHandler.
 */
@interface RCTNetworkingTestHandler : NSObject <RCTURLRequestHandler>
@property (atomic, assign) NSUInteger requestCount;
@end

@implementation RCTNetworkingTestHandler

+ (NSString *)moduleName
{
  return @"RCTNetworkingTestHandler";
}

- (BOOL)canHandleRequest:(NSURLRequest *)request
{
  return [request.URL.scheme isEqualToString:@"https"];
}

- (id)sendRequest:(NSURLRequest *)request withDelegate:(id<RCTURLRequestDelegate>)delegate
{
  self.requestCount++;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
    [delegate URLRequest:request
        didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:request.URL
                                                       statusCode:200
                                                      HTTPVersion:@"HTTP/1.1"
                                                     headerFields:nil]];
    [delegate URLRequest:request didReceiveData:[@"OK" dataUsingEncoding:NSUTF8StringEncoding]];
    [delegate URLRequest:request didCompleteWithError:nil];
  });
  return request;
}

@end

@interface RCTNetworkingTests : XCTestCase
@end

@implementation RCTNetworkingTests {
  RCTNetworkingWithEventBlock *_networking;
  RCTNetworkingTestHandler *_handler;
}

- (void)setUp
{
  [super setUp];
  _handler = [RCTNetworkingTestHandler new];
  NSArray<id<RCTURLRequestHandler>> *handlers = @[ [RCTFileRequestHandler new], _handler ];
  _networking =
      [[RCTNetworkingWithEventBlock alloc] initWithHandlersProvider:^(__unused RCTModuleRegistry *moduleRegistry) {
        return handlers;
      }];
  [_networking setValue:dispatch_queue_create("RCTNetworkingTests", DISPATCH_QUEUE_SERIAL) forKey:@"methodQueue"];
}

- (void)tearDown
{
  [_networking invalidate];
  [super tearDown];
}

/**
 * Sends a request and returns, in this order, what JavaScript gets until the request is complete.
 */
- (NSArray<NSArray *> *)messagesForRequestWithData:(NSDictionary *)data
{
  XCTestExpectation *expectation = [self expectationWithDescription:@"The request completes"];
  NSMutableArray<NSArray *> *messages = [NSMutableArray new];
  _networking.eventBlock = ^(NSString *name, NSArray *body) {
    [messages addObject:@[ name, body ]];
    if ([name isEqualToString:@"didCompleteNetworkResponse"]) {
      [expectation fulfill];
    }
  };
  JS::NativeNetworkingIOS::SpecSendRequestQuery query(@{
    @"method" : @"POST",
    @"url" : @"https://example.com/upload",
    @"data" : data,
    @"headers" : @{},
    @"responseType" : @"text",
    @"incrementalUpdates" : @NO,
    @"timeout" : @0,
    @"withCredentials" : @NO,
  });
  [(id<NativeNetworkingIOSSpec>)_networking sendRequest:query
                                               callback:^(NSArray *arguments) {
                                                 [messages addObject:@[ @"callback", arguments ]];
                                               }];
  [self waitForExpectations:@[ expectation ] timeout:5];
  return messages;
}

- (void)expectErrorAfterRequestIDWithData:(NSDictionary *)data
{
  NSArray<NSArray *> *messages = [self messagesForRequestWithData:data];

  XCTAssertEqual(messages.count, 2);
  XCTAssertEqualObjects(messages.firstObject.firstObject, @"callback");
  XCTAssertEqualObjects(messages.lastObject.firstObject, @"didCompleteNetworkResponse");
  NSArray *callbackArguments = messages.firstObject.lastObject;
  NSArray *completion = messages.lastObject.lastObject;
  XCTAssertEqual(completion.count, 3);
  XCTAssertEqualObjects(completion.firstObject, callbackArguments.firstObject);
  XCTAssertTrue([completion[1] isKindOfClass:NSString.class] && [completion[1] length] > 0);
  XCTAssertEqualObjects(completion.lastObject, @NO);
  XCTAssertEqual(_handler.requestCount, 0);
}

- (void)testReportsErrorForFormWithMissingFile
{
  [self expectErrorAfterRequestIDWithData:@{
    @"formData" : @[
      @{@"string" : @"one", @"headers" : @{@"content-disposition" : @"form-data; name=\"a\""}},
      @{@"uri" : @"file:///does/not/exist.jpg", @"headers" : @{@"content-disposition" : @"form-data; name=\"b\""}},
      @{@"string" : @"three", @"headers" : @{@"content-disposition" : @"form-data; name=\"c\""}},
    ]
  }];
}

- (void)testReportsErrorForBodyWithMissingFile
{
  [self expectErrorAfterRequestIDWithData:@{@"uri" : @"file:///does/not/exist.jpg"}];
}

- (void)testReportsErrorForBodyWithUnsupportedURI
{
  [self expectErrorAfterRequestIDWithData:@{@"uri" : @"unsupported://photo.jpg"}];
}

- (void)testSendsRequestAfterOneWithMissingFile
{
  NSArray<NSArray *> *failed = [self messagesForRequestWithData:@{@"uri" : @"file:///does/not/exist.jpg"}];
  NSArray<NSArray *> *sent = [self messagesForRequestWithData:@{@"string" : @"body"}];

  XCTAssertEqual(_handler.requestCount, 1);
  NSNumber *requestID = [sent.firstObject.lastObject firstObject];
  XCTAssertNotEqualObjects(requestID, [failed.firstObject.lastObject firstObject]);
  XCTAssertEqualObjects(sent, (@[
                          @[ @"callback", @[ requestID ] ],
                          @[ @"didReceiveNetworkResponse", @[ requestID, @200, @{}, @"https://example.com/upload" ] ],
                          @[ @"didReceiveNetworkData", @[ requestID, @"OK" ] ],
                          @[ @"didCompleteNetworkResponse", @[ requestID, [NSNull null], @NO ] ],
                        ]));
}

@end
