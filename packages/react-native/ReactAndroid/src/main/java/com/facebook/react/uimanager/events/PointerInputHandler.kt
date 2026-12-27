/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.uimanager.events

import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup

/** Takes the input of the root views for the shared pointer events backend. */
internal interface PointerInputHandler {
  /**
   * Handles a touch or hover event of a root view, before the views in it do.
   *
   * @param event in the coordinates of the root view
   * @param isCapture whether the root view was asked to intercept the event
   */
  fun handleMotionEvent(rootView: ViewGroup, event: MotionEvent, isCapture: Boolean)

  /** Handles that a native view uses the pointers of an event for a gesture, like a scroll. */
  fun handleNativeGesture(rootView: ViewGroup, view: View, event: MotionEvent)

  /** Cancels what is pressed, because an alert or another activity has opened above it. */
  fun cancelPresses()
}
