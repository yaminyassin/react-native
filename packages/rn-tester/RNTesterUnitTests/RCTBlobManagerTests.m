/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <XCTest/XCTest.h>

#import <React/RCTBlobManager.h>
#import <React/RCTMockDef.h>

RCT_MOCK_REF(RCTBlobManager, dispatch_async);

/** Mutable data that counts how often all of it is copied. */
@interface RCTCopyCountingData : NSMutableData

@property (nonatomic, readonly) NSUInteger copyCount;

@end

@implementation RCTCopyCountingData {
  NSMutableData *_storage;
}

- (instancetype)initWithLength:(NSUInteger)length
{
  if ((self = [super init])) {
    _storage = [[NSMutableData alloc] initWithLength:length];
  }
  return self;
}

- (NSUInteger)length
{
  return _storage.length;
}

- (void)setLength:(NSUInteger)length
{
  _storage.length = length;
}

- (const void *)bytes
{
  return _storage.bytes;
}

- (void *)mutableBytes
{
  return _storage.mutableBytes;
}

- (id)copyWithZone:(NSZone *)zone
{
  _copyCount++;
  return [_storage copyWithZone:zone];
}

@end

@interface RCTBlobManagerTests : XCTestCase

@end

@implementation RCTBlobManagerTests {
  RCTBlobManager *_module;
  NSMutableData *_data;
  NSString *_blobId;
}

- (void)setUp
{
  [super setUp];

  _module = [RCTBlobManager new];
  [_module initialize];
  NSInteger size = 120;
  _data = [NSMutableData dataWithCapacity:size];
  for (NSInteger i = 0; i < size / 4; i++) {
    uint32_t randomBits = arc4random();
    [_data appendBytes:(void *)&randomBits length:4];
  }
  _blobId = [NSUUID UUID].UUIDString;
  [_module store:_data withId:_blobId];
}

- (void)testResolve
{
  XCTAssertTrue([_data isEqualToData:[_module resolve:_blobId offset:0 size:_data.length]]);
  NSData *rangeData = [_data subdataWithRange:NSMakeRange(30, _data.length - 30)];
  XCTAssertTrue([rangeData isEqualToData:[_module resolve:_blobId offset:30 size:_data.length - 30]]);
}

static NSMutableData *RandomData(NSUInteger length)
{
  NSMutableData *data = [NSMutableData dataWithLength:length];
  arc4random_buf(data.mutableBytes, length);
  return data;
}

static NSArray<NSData *> *ImmutableData(NSUInteger length)
{
  NSData *data = RandomData(length);
  // CFData is a kind of NSMutableData, even when it is immutable.
  return @[ [NSData dataWithData:data], CFBridgingRelease(CFDataCreate(NULL, data.bytes, length)) ];
}

- (void)testResolveSlice
{
  // Foundation has different kinds of slices for small and for large ranges.
  for (NSNumber *size in @[ @120, @(256 * 1024) ]) {
    const NSUInteger length = size.unsignedIntegerValue;
    const NSRange ranges[] = {
        {0, length / 2}, // start
        {length / 4, length / 2}, // middle
        {length / 2, length / 2}, // end
        {0, length - 1},
        {1, length - 1},
        {0, 0}, // empty
        {length / 2, 0},
        {length, 0},
    };
    for (NSData *data in [ImmutableData(length) arrayByAddingObject:RandomData(length)]) {
      NSString *blobId = [_module store:data];
      for (size_t i = 0; i < sizeof(ranges) / sizeof(ranges[0]); i++) {
        const NSRange range = ranges[i];
        NSData *expected = [NSData dataWithBytes:(const char *)data.bytes + range.location length:range.length];
        NSData *slice = [_module resolve:blobId offset:range.location size:range.length];
        XCTAssertEqualObjects(slice, expected, @"%@ of %@", NSStringFromRange(range), data.class);
      }
    }
  }
}

- (void)testResolveSliceOutsideOfBlob
{
  const NSInteger length = 64 * 1024;
  const NSInteger ranges[][2] = {
      {0, length + 1}, // past the end
      {1, length},
      {length, 1},
      {NSIntegerMax, NSIntegerMax},
      {-1, 1}, // before the start
      {-1, 2}, // the end wraps around to 1
      {NSIntegerMin, 1},
      {1, -1}, // no size
      {length, -1},
      {0, -2},
  };
  for (NSData *data in [ImmutableData(length) arrayByAddingObject:RandomData(length)]) {
    NSString *blobId = [_module store:data];
    for (size_t i = 0; i < sizeof(ranges) / sizeof(ranges[0]); i++) {
      XCTAssertThrowsSpecificNamed(
          [_module resolve:blobId offset:ranges[i][0] size:ranges[i][1]],
          NSException,
          NSRangeException,
          @"offset %ld, size %ld of %@",
          (long)ranges[i][0],
          (long)ranges[i][1],
          data.class);
    }
  }
}

- (void)testSliceOutlivesBlob
{
  const NSUInteger size = 64 * 1024;
  NSData *expected;
  NSData *slice;
  @autoreleasepool {
    NSMutableData *data = RandomData(4 * size);
    NSString *blobId = [_module store:data];
    expected = [NSData dataWithBytes:(const char *)data.bytes + size length:size];
    slice = [_module resolve:blobId offset:size size:size];

    [data resetBytesInRange:NSMakeRange(0, data.length)];
    XCTAssertEqualObjects(slice, expected);
    [_module remove:blobId];
  }
  XCTAssertEqualObjects(slice, expected);
}

- (void)testSliceOfMutableDataDoesNotCopyAllOfIt
{
  const NSUInteger size = 64 * 1024;
  RCTCopyCountingData *data = [[RCTCopyCountingData alloc] initWithLength:4 * size];
  NSString *blobId = [_module store:data];

  XCTAssertEqual([_module resolve:blobId offset:size size:size].length, size);
  XCTAssertEqual(data.copyCount, 0u);
}

- (void)testSliceOfImmutableDataIsNotCopied
{
  const NSUInteger size = 64 * 1024;
  for (NSData *data in ImmutableData(4 * size)) {
    NSString *blobId = [_module store:data];
    NSData *slice = [_module resolve:blobId offset:size size:size];
    XCTAssertEqual((const char *)slice.bytes, (const char *)data.bytes + size, @"%@", data.class);
  }
}

- (void)testResolveMap
{
  NSDictionary<NSString *, id> *map = @{
    @"blobId" : _blobId,
    @"size" : @(_data.length),
    @"offset" : @0,
  };
  XCTAssertTrue([_data isEqualToData:[_module resolve:map]]);
}

- (void)testResolveURL
{
  NSURLComponents *components = [NSURLComponents new];
  [components setPath:_blobId];
  [components setQuery:[NSString stringWithFormat:@"offset=0&size=%lu", (unsigned long)_data.length]];
  XCTAssertTrue([_data isEqualToData:[_module resolveURL:[components URL]]]);

  [components setQuery:@"offset=30&size=40"];
  XCTAssertEqualObjects([_module resolveURL:[components URL]], [_data subdataWithRange:NSMakeRange(30, 40)]);
}

- (void)testRemove
{
  XCTAssertNotNil([_module resolve:_blobId offset:0 size:_data.length]);
  [_module remove:_blobId];
  XCTAssertNil([_module resolve:_blobId offset:0 size:_data.length]);
}

static void dispatch_async_mock([[maybe_unused]] dispatch_queue_t queue, dispatch_block_t block)
{
  if (block) {
    block();
  }
}

- (void)testCreateFromParts
{
  RCT_MOCK_SET(RCTBlobManager, dispatch_async, dispatch_async_mock);

  NSDictionary<NSString *, id> *blobData = @{
    @"blobId" : _blobId,
    @"offset" : @0,
    @"size" : @(_data.length),
  };
  NSDictionary<NSString *, id> *blob = @{
    @"data" : blobData,
    @"type" : @"blob",
  };
  NSString *stringData = @"i \u2665 dogs";
  NSDictionary<NSString *, id> *string = @{
    @"data" : stringData,
    @"type" : @"string",
  };
  NSString *resultId = [NSUUID UUID].UUIDString;
  NSArray<id> *parts = @[ blob, string ];

  [_module createFromParts:parts withId:resultId];

  NSMutableData *expectedData = [NSMutableData new];
  [expectedData appendData:_data];
  [expectedData appendData:[stringData dataUsingEncoding:NSUTF8StringEncoding]];

  NSData *result = [_module resolve:resultId offset:0 size:expectedData.length];

  XCTAssertTrue([expectedData isEqualToData:result]);

  RCT_MOCK_RESET(RCTBlobManager, dispatch_async);
}

- (void)testCreateFromPartsWithSlices
{
  RCT_MOCK_SET(RCTBlobManager, dispatch_async, dispatch_async_mock);

  NSString *resultId = [NSUUID UUID].UUIDString;
  [_module createFromParts:@[
    @{@"type" : @"blob", @"data" : @{@"blobId" : _blobId, @"offset" : @80, @"size" : @40}},
    @{@"type" : @"string", @"data" : @"-"},
    @{@"type" : @"blob", @"data" : @{@"blobId" : _blobId, @"offset" : @0, @"size" : @10}},
  ]
                    withId:resultId];

  NSMutableData *expected = [[_data subdataWithRange:NSMakeRange(80, 40)] mutableCopy];
  [expected appendData:[@"-" dataUsingEncoding:NSUTF8StringEncoding]];
  [expected appendData:[_data subdataWithRange:NSMakeRange(0, 10)]];
  XCTAssertEqualObjects([_module resolve:resultId offset:0 size:expected.length], expected);

  RCT_MOCK_RESET(RCTBlobManager, dispatch_async);
}

@end
