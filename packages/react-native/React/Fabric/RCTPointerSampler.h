/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include <react/cxxstableapi/PrivateGuard.h>

#import <React/RCTPrimitives.h>
#import <UIKit/UIKit.h>

#if !TARGET_OS_TV

NS_ASSUME_NONNULL_BEGIN

@class RCTSurfacePresenter;

/*
 * Turns the touches and the hovering on a root view into samples for the shared pointer events backend: where a pointer
 * is, what is under it, and which of its buttons are pressed.
 *
 * This is where everything belongs that is special about the input of UIKit. It knows nothing about the events of the
 * W3C specification. It only watches: views and other gesture recognizers get all input as well.
 *
 * Main thread only.
 */
@interface RCTPointerSampler : UIGestureRecognizer

- (void)attachToView:(UIView *)view;
- (void)detachFromView:(UIView *)view;

/*
 * Offset of the attached view relative to the root component in points.
 */
@property (nonatomic, assign) CGPoint viewOriginOffset;

/*
 * Lets all samplers find the surfaces of a presenter. Can be called on any thread.
 */
+ (void)addSurfacePresenter:(RCTSurfacePresenter *)surfacePresenter;

/*
 * The views of a surface changed, so something else can be under a pointer that rests.
 */
+ (void)viewsDidChangeOnSurface:(ReactTag)rootTag;

/*
 * Whether `touchAction` lets a scroll view begin to pan or to zoom with the touches of its gesture recognizer.
 */
+ (BOOL)canGestureRecognizer:(UIGestureRecognizer *)gestureRecognizer beginInScrollView:(UIScrollView *)scrollView;

@end

NS_ASSUME_NONNULL_END

#endif // !TARGET_OS_TV
