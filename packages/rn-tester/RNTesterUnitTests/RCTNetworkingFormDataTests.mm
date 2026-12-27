/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <XCTest/XCTest.h>

#import <FBReactNativeSpec/FBReactNativeSpec.h>
#import <React/RCTFileRequestHandler.h>
#import <React/RCTLog.h>
#import <React/RCTNetworking.h>

/**
 * There is no JavaScript in these tests, so its events go nowhere.
 */
@interface RCTNetworkingWithoutJavaScript : RCTNetworking
@end

@implementation RCTNetworkingWithoutJavaScript

- (void)sendEventWithName:(__unused NSString *)name body:(__unused id)body
{
}

@end

/**
 * Stands in for the network. Files are still read by RCTFileRequestHandler.
 */
@interface RCTFormUploadHandler : NSObject <RCTURLRequestHandler>
@property (atomic, copy) void (^onUpload)(NSURLRequest *request);
@end

@implementation RCTFormUploadHandler

+ (NSString *)moduleName
{
  return @"RCTFormUploadHandler";
}

- (BOOL)canHandleRequest:(NSURLRequest *)request
{
  return [request.URL.scheme isEqualToString:@"https"];
}

- (id)sendRequest:(NSURLRequest *)request withDelegate:(id<RCTURLRequestDelegate>)delegate
{
  self.onUpload(request);
  return request;
}

@end

static NSDictionary *partWithHeader(NSString *type, NSString *value, NSString *header, NSString *headerValue)
{
  return @{type : value, @"headers" : @{header : headerValue}};
}

@interface RCTNetworkingFormDataTests : XCTestCase
@end

@implementation RCTNetworkingFormDataTests {
  RCTNetworking *_networking;
  RCTFormUploadHandler *_uploadHandler;
  NSURL *_directory;
}

- (void)setUp
{
  [super setUp];
  _directory = [[NSURL fileURLWithPath:NSTemporaryDirectory()] URLByAppendingPathComponent:NSUUID.UUID.UUIDString];
  [NSFileManager.defaultManager createDirectoryAtURL:_directory
                         withIntermediateDirectories:YES
                                          attributes:nil
                                               error:nil];

  _uploadHandler = [RCTFormUploadHandler new];
  NSArray<id<RCTURLRequestHandler>> *handlers = @[ [RCTFileRequestHandler new], _uploadHandler ];
  _networking =
      [[RCTNetworkingWithoutJavaScript alloc] initWithHandlersProvider:^(__unused RCTModuleRegistry *moduleRegistry) {
        return handlers;
      }];
  [_networking setValue:dispatch_queue_create("RCTNetworkingFormDataTests", DISPATCH_QUEUE_SERIAL)
                 forKey:@"methodQueue"];
}

- (void)tearDown
{
  [_networking invalidate];
  [NSFileManager.defaultManager removeItemAtURL:_directory error:nil];
  [super tearDown];
}

- (NSString *)uriOfFileNamed:(NSString *)name content:(NSString *)content
{
  NSURL *url = [_directory URLByAppendingPathComponent:name];
  XCTAssertTrue([content writeToURL:url atomically:YES encoding:NSUTF8StringEncoding error:nil]);
  return url.absoluteString;
}

- (void)sendForm:(NSArray<NSDictionary *> *)form
{
  JS::NativeNetworkingIOS::SpecSendRequestQuery query(@{
    @"method" : @"POST",
    @"url" : @"https://example.com/upload",
    @"data" : @{@"formData" : form},
    @"headers" : @{},
    @"responseType" : @"text",
    @"incrementalUpdates" : @NO,
    @"timeout" : @0,
    @"withCredentials" : @NO,
  });
  [(id<NativeNetworkingIOSSpec>)_networking sendRequest:query
                                               callback:^(__unused NSArray *response){
                                               }];
}

/**
 * The body of the upload, with the random boundary replaced by BOUNDARY.
 */
- (NSString *)bodyOfUploadWithForm:(NSArray<NSDictionary *> *)form
{
  XCTestExpectation *expectation = [self expectationWithDescription:@"The form is uploaded"];
  __block NSURLRequest *upload = nil;
  _uploadHandler.onUpload = ^(NSURLRequest *request) {
    upload = request;
    [expectation fulfill];
  };
  [self sendForm:form];
  [self waitForExpectations:@[ expectation ] timeout:10];

  NSString *contentType = [upload valueForHTTPHeaderField:@"Content-Type"];
  NSString *typeBeforeBoundary = @"multipart/form-data; boundary=";
  XCTAssertTrue([contentType hasPrefix:typeBeforeBoundary]);
  NSString *boundary = [contentType substringFromIndex:typeBeforeBoundary.length];
  NSString *body = [[NSString alloc] initWithData:upload.HTTPBody encoding:NSUTF8StringEncoding];
  return [body stringByReplacingOccurrencesOfString:boundary withString:@"BOUNDARY"];
}

- (void)testManyTextPartsDoNotOverflowTheStack
{
  NSMutableArray<NSDictionary *> *form = [NSMutableArray new];
  NSMutableString *expectedBody = [NSMutableString new];
  for (int i = 0; i < 5000; i++) {
    NSString *value = [NSString stringWithFormat:@"value %d", i];
    NSString *disposition = [NSString stringWithFormat:@"form-data; name=\"field%d\"", i];
    [form addObject:partWithHeader(@"string", value, @"content-disposition", disposition)];
    [expectedBody appendFormat:@"--BOUNDARY\r\ncontent-disposition: %@\r\n\r\n%@\r\n", disposition, value];
  }
  [expectedBody appendString:@"--BOUNDARY--\r\n"];

  XCTAssertTrue([[self bodyOfUploadWithForm:form] isEqualToString:expectedBody]);
}

- (void)testPartsThatAreReadyAtOnceAndFilesKeepTheirOrder
{
  NSString *body = [self bodyOfUploadWithForm:@[
    partWithHeader(@"string", @"one", @"content-disposition", @"form-data; name=\"a\""),
    partWithHeader(@"uri", [self uriOfFileNamed:@"2.png" content:@"two"], @"content-type", @"replaced/type"),
    partWithHeader(@"base64", @"dGhyZWU=", @"content-disposition", @"form-data; name=\"c\""),
    partWithHeader(@"string", @"", @"content-disposition", @"form-data; name=\"d\""),
    partWithHeader(@"uri", [self uriOfFileNamed:@"5.txt" content:@"five"], @"content-type", @"replaced/type"),
    partWithHeader(@"uri", [self uriOfFileNamed:@"6.png" content:@"six"], @"content-type", @"replaced/type"),
    partWithHeader(@"string", @"seven", @"content-disposition", @"form-data; name=\"g\""),
  ]];

  XCTAssertEqualObjects(
      body,
      @"--BOUNDARY\r\ncontent-disposition: form-data; name=\"a\"\r\n\r\none\r\n"
       "--BOUNDARY\r\ncontent-type: image/png\r\n\r\ntwo\r\n"
       "--BOUNDARY\r\ncontent-disposition: form-data; name=\"c\"\r\n\r\nthree\r\n"
       "--BOUNDARY\r\ncontent-disposition: form-data; name=\"d\"\r\n\r\n\r\n"
       "--BOUNDARY\r\ncontent-type: text/plain\r\n\r\nfive\r\n"
       "--BOUNDARY\r\ncontent-type: image/png\r\n\r\nsix\r\n"
       "--BOUNDARY\r\ncontent-disposition: form-data; name=\"g\"\r\n\r\nseven\r\n"
       "--BOUNDARY--\r\n");
}

- (void)testFormOfFilesOnly
{
  NSString *body = [self bodyOfUploadWithForm:@[
    partWithHeader(@"uri", [self uriOfFileNamed:@"1.png" content:@"one"], @"content-type", @"replaced/type"),
    partWithHeader(@"uri", [self uriOfFileNamed:@"2.txt" content:@"two"], @"content-type", @"replaced/type"),
  ]];

  XCTAssertEqualObjects(
      body,
      @"--BOUNDARY\r\ncontent-type: image/png\r\n\r\none\r\n"
       "--BOUNDARY\r\ncontent-type: text/plain\r\n\r\ntwo\r\n"
       "--BOUNDARY--\r\n");
}

- (void)testFormWithUnreadableFileIsNotSent
{
  XCTestExpectation *logExpectation = [self expectationWithDescription:@"The error is logged"];
  RCTLogFunction originalLogFunction = RCTGetLogFunction();
  RCTSetLogFunction(
      ^(__unused RCTLogLevel level,
        __unused RCTLogSource source,
        __unused NSString *fileName,
        __unused NSNumber *lineNumber,
        NSString *message) {
        if ([message containsString:@"Error processing request body"]) {
          [logExpectation fulfill];
        }
      });
  XCTestExpectation *uploadExpectation = [self expectationWithDescription:@"The form is uploaded"];
  uploadExpectation.inverted = YES;
  _uploadHandler.onUpload = ^(__unused NSURLRequest *request) {
    [uploadExpectation fulfill];
  };

  [self sendForm:@[
    partWithHeader(@"string", @"one", @"content-disposition", @"form-data; name=\"a\""),
    partWithHeader(@"uri", @"file:///does/not/exist.png", @"content-disposition", @"form-data; name=\"b\""),
    partWithHeader(@"string", @"three", @"content-disposition", @"form-data; name=\"c\""),
  ]];
  [self waitForExpectations:@[ logExpectation ] timeout:10];
  RCTSetLogFunction(originalLogFunction);

  [self waitForExpectations:@[ uploadExpectation ] timeout:0.1];
}

@end
