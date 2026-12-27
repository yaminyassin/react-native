/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric

import com.facebook.react.fabric.events.EventEmitterWrapper

/** The shared pointer events backend, `PointerEventsBackend.h`. */
internal interface PointerSampleReceiver {
  /**
   * Takes what is true about a pointer at one moment, see `PointerSample.h`.
   *
   * @param target the deepest node under the pointer, null when it is the root of the surface
   * @param targetX where the pointer is in the target, in dips
   * @param isInSurface false when the pointer is not over the surface, or gone
   * @param isTargetKnown false when nothing has looked for the target
   * @param isDirect whether the pointer touches what it acts on, like a finger
   * @param canHover false when the pointer is gone after its release
   * @param isCancelled whether there is no more input from the pointer
   * @param pointerType one of the `POINTER_TYPE_` constants
   * @param buttons the bits of `MouseEvent.buttons`
   * @param metaState see [android.view.MotionEvent.getMetaState]
   * @param readings [READING_SIZE] numbers for each reading of the pointer, the oldest one first:
   *   the time in milliseconds, the position in the surface (x, y) and on the screen (x, y), the
   *   width and height, the pressure (NaN when it is not measured), and the altitude and azimuth
   *   angles. Lengths are in dips.
   * @return false when nothing happened because the target is needed, see
   *   `PointerEventsBackend::needsTarget()`
   */
  fun handlePointerSample(
      surfaceId: Int,
      target: EventEmitterWrapper?,
      targetX: Float,
      targetY: Float,
      isInSurface: Boolean,
      isTargetKnown: Boolean,
      isDirect: Boolean,
      canHover: Boolean,
      isCancelled: Boolean,
      pointerId: Int,
      pointerType: Int,
      buttons: Int,
      metaState: Int,
      readings: DoubleArray,
      readingCount: Int,
  ): Boolean

  /**
   * Whether `touchAction` lets a view scroll with a pointer, see `PointerEventsBackend::canPan()`.
   */
  fun canPan(pointerId: Int, viewTag: Int, distanceX: Float, distanceY: Float): Boolean

  companion object {
    const val POINTER_TYPE_MOUSE: Int = 1
    const val POINTER_TYPE_PEN: Int = 2
    const val POINTER_TYPE_TOUCH: Int = 3

    const val READING_SIZE: Int = 10
  }
}
